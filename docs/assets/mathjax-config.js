/* MathJax v3 configuration — full LaTeX rendering for challenge pages. */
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
