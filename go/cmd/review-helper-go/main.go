// Command review-helper-go is the Go implementation of the Review Helper
// standard (standards/CLI.md), run through the review-helper dispatcher.
package main

import (
	"context"
	"os"

	"github.com/exodist/Review-Helper/go/internal/cli"
)

func main() {
	os.Exit(cli.Run(context.Background(), os.Args[1:], os.Stdout, os.Stderr))
}
