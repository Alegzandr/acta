export default import.meta.glob<string>(["../../../docs/guide/fr/*.md", "!**/README.md"], {
  query: "?raw",
  import: "default",
  eager: true,
});
