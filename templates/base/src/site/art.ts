// The front page's background (shell.ts, the `door` layout): soft glows in
// the site's accent and a dotted grid that fades out from the middle. Pure
// SVG with classes only: the pages run under a strict CSP (no style=
// attributes), so every colour is CSS's (the library's .kb-art-* rules, or
// your own in src/ui/site.css). Keep it still: a moving background makes the
// page stutter on a slow machine and in the editor's preview.

export const DOOR_ART = `<svg class="kb-art" viewBox="0 0 1440 900" preserveAspectRatio="xMidYMid slice" xmlns="http://www.w3.org/2000/svg" focusable="false">
<defs>
<pattern id="kb-art-dots" width="26" height="26" patternUnits="userSpaceOnUse"><circle cx="1.5" cy="1.5" r="1.1" class="kb-art-dot"/></pattern>
<radialGradient id="kb-art-fade" cx="50%" cy="50%" r="55%"><stop offset="0.15" stop-color="#fff"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient>
<mask id="kb-art-mask"><rect width="1440" height="900" fill="url(#kb-art-fade)"/></mask>
<filter id="kb-art-blur" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="80"/></filter>
</defs>
<g filter="url(#kb-art-blur)">
<circle class="kb-art-glow kb-art-glow-1" cx="330" cy="230" r="270"/>
<circle class="kb-art-glow kb-art-glow-2" cx="1150" cy="280" r="250"/>
<circle class="kb-art-glow kb-art-glow-3" cx="800" cy="820" r="300"/>
</g>
<rect width="1440" height="900" fill="url(#kb-art-dots)" mask="url(#kb-art-mask)"/>
</svg>`;
