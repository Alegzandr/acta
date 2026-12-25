export default import.meta.glob<string>(["../../../docs/guide/*.md", "!**/README.md"], {
  query: "?raw",
  import: "default",
  eager: true,
});
