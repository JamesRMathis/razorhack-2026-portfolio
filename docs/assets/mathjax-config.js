/* MathJax v3 configuration for full LaTeX rendering on challenge pages. */
window.MathJax = {
  tex: {
    inlineMath: [["\\(", "\\)"]],
    displayMath: [["\\[", "\\]"], ["$$", "$$"]],
    processEscapes: true
  },
  options: {
    // Never typeset inside code / preformatted blocks.
    skipHtmlTags: ["script", "noscript", "style", "textarea", "pre", "code"]
  }
};
