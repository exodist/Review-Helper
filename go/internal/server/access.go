package server

// The local access layer (standards/API.md, "The local access layer"):
// the Host check, the token beyond loopback, and the checks on every POST.

import (
	"crypto/subtle"
	"net"
	"net/http"
	"net/netip"
	"regexp"
	"strconv"
	"strings"
)

// access admits requests to a server.
type access struct {
	token string // what clients other than loopback need; "" when none do
	port  int    // the server's port, naming its cookie
	hosts map[string]bool
}

func newAccess(token string, port int, allowHosts []string) *access {
	a := &access{token: token, port: port, hosts: map[string]bool{}}
	for _, h := range append([]string{"127.0.0.1", "localhost", "::1"}, allowHosts...) {
		a.hosts[hostKey(h)] = true
	}
	return a
}

// hostKey is one spelling per host: lower case, and an IPv6 address
// without brackets, in its shortest form.
func hostKey(name string) string {
	name = strings.ToLower(name)
	if inner, ok := strings.CutPrefix(name, "["); ok {
		name = strings.TrimSuffix(inner, "]")
	}
	if strings.Contains(name, ":") {
		if addr, err := netip.ParseAddr(name); err == nil {
			return addr.String()
		}
	}
	return name
}

var hostHeader = regexp.MustCompile(`^(?:\[([0-9A-Fa-f:.]+)\]|([^:\[\]]+))(?::[0-9]+)?$`)

// hostAllowed reports whether a Host header names this machine as the
// server knows it.
func (a *access) hostAllowed(host string) bool {
	m := hostHeader.FindStringSubmatch(host)
	return m != nil && a.hosts[hostKey(m[1]+m[2])]
}

// cookieName is the server's cookie: browsers share cookies across ports,
// so two servers need two names or each logs the other out.
func (a *access) cookieName() string { return "rh_token_" + strconv.Itoa(a.port) }

// wrap puts the layer in front of next: the Host check keeps out pages that
// rebind DNS; then, with a token, a client other than loopback needs it, in
// the URL once (traded for a cookie) or in that cookie.
func (a *access) wrap(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !a.hostAllowed(r.Host) {
			writeError(w, http.StatusForbidden, "Requests must address 127.0.0.1, localhost or an allowed host")
			return
		}
		if a.token == "" || isLoopback(r) {
			next.ServeHTTP(w, r)
			return
		}
		if a.sameToken(r.URL.Query().Get("token")) {
			a.login(w)
			return
		}
		if c, err := r.Cookie(a.cookieName()); err == nil && a.sameToken(c.Value) {
			next.ServeHTTP(w, r)
			return
		}
		h := w.Header()
		h.Set("Content-Type", "text/plain; charset=utf-8")
		h.Set("Cache-Control", "no-store")
		w.WriteHeader(http.StatusUnauthorized)
		_, _ = w.Write([]byte("This review server needs a token from another machine.\n" +
			"Open the URL review-helper printed when it started, the one ending in ?token=...;\n" +
			"it sets a cookie so this browser can use the page.\n"))
	})
}

// sameToken compares in time that depends only on the length.
func (a *access) sameToken(given string) bool {
	return given != "" && subtle.ConstantTimeCompare([]byte(given), []byte(a.token)) == 1
}

// login trades the token in the URL for a cookie and sends the browser to
// the page, dropping the token from the address bar and history. Nothing
// from the request reaches Location.
func (a *access) login(w http.ResponseWriter) {
	http.SetCookie(w, &http.Cookie{
		Name:     a.cookieName(),
		Value:    a.token,
		Path:     "/",
		HttpOnly: true,
		SameSite: http.SameSiteLaxMode,
	})
	h := w.Header()
	h.Set("Location", "/")
	h.Set("Cache-Control", "no-store")
	h.Set("Content-Type", "text/plain; charset=utf-8")
	w.WriteHeader(http.StatusSeeOther)
}

// isLoopback reports whether the client is on this machine's loopback.
func isLoopback(r *http.Request) bool {
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		host = r.RemoteAddr
	}
	addr, err := netip.ParseAddr(host)
	return err == nil && addr.Unmap().IsLoopback()
}

// postOnly checks a POST before its handler: a JSON body, which a form on
// another site cannot send without a CORS preflight this server never
// grants, and no Origin but the server's own.
func postOnly(h handlerFunc) handlerFunc {
	return func(w http.ResponseWriter, r *http.Request) error {
		ct, _, _ := strings.Cut(r.Header.Get("Content-Type"), ";")
		if !strings.EqualFold(strings.TrimSpace(ct), "application/json") {
			return &apiError{http.StatusUnsupportedMediaType, "POST bodies must be application/json"}
		}
		if origin, ok := r.Header["Origin"]; ok && (len(origin) != 1 || !strings.EqualFold(origin[0], "http://"+r.Host)) {
			return &apiError{http.StatusForbidden, "Cross-origin requests are refused"}
		}
		return h(w, r)
	}
}
