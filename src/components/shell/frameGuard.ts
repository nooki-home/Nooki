// Clickjacking guard (architecture S11): a meta CSP cannot set frame-ancestors, so the page ships hidden
// and the inline script reveals it only when it is the top window. A sandboxed iframe that blocks scripts
// therefore sees nothing (hiding from script would be defeatable the same way). Both are inline and
// hash-covered by scripts/csp.mjs; keep them free of characters React would escape so the hashes match.
// The app needs JavaScript anyway, so a visitor without it loses nothing.
// display:none, not visibility:hidden (X-01): a descendant with visibility:visible (the Recharts tooltip sets
// it inline) would show through a hidden root; nothing inside a display:none root is rendered or clickable.
export const HIDE_UNTIL_TOP = "html{display:none}";
export const FRAME_BUSTER = "try{if(top===self)document.documentElement.style.display='block'}catch(e){}";
