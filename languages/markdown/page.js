// The Markdown plugin's page module (standards/PLUGINS.md, section 6.5): a
// block's documentation rendered through the page's own Markdown renderer
// (context.markdown), so the plugin carries no library.

export const pageApi = 1;

export function renderDocs(text, context) {
    return context.markdown(text);
}
