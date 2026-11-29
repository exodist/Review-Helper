// The TypeScript plugin's page module (standards/PLUGINS.md, section 6.5):
// the JavaScript plugin's, which TypeScript depends on (section 5.9). JSDoc,
// import links and resolution are the same; the JavaScript module looks at
// context.kind where TypeScript differs (which extension a relative
// import tries first).

export * from '../javascript/page.js';
