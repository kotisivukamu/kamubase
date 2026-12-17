// The front door's background: soft glows in the site's accent and a dotted
// grid that fades out from the middle, under the sign-in card. Still: an
// earlier version turned rings of nodes around the card, and even as
// compositor-only layers that stuttered now and then in a busy browser (the
// editor's preview, Firefox), so nothing here moves. Pure SVG drawn under
// the strict CSP (no style attributes): every colour is ui.css's, on the
// classes below, so the accent and dark mode reach it.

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

// The control panel's door: no accent glow and no orbit, but a cool,
// darker ground with a drafting grid that fades out from the middle, two
// dashed axes and corner marks framing the card, like a plan on a desk.
// Plain to the point of dry, so it reads as the operators' door at a glance
// next to the audience's. Colours are ui.css's (`.kb-panel-*`).
const corner = (x: number, y: number, dx: number, dy: number) => `<path d="M${x} ${y + 34 * dy}V${y}H${x + 34 * dx}" class="kb-panel-corner"/>`;
const tick = (x: number) => `<path d="M${x} 444V456" class="kb-panel-tick"/>`;

export const PANEL_ART = `<svg class="kb-art" viewBox="0 0 1440 900" preserveAspectRatio="xMidYMid slice" xmlns="http://www.w3.org/2000/svg" focusable="false">
<defs>
<pattern id="kb-panel-fine" width="12" height="12" patternUnits="userSpaceOnUse"><path d="M12 0H0V12" class="kb-panel-line-fine"/></pattern>
<pattern id="kb-panel-grid" width="60" height="60" patternUnits="userSpaceOnUse" x="0" y="30"><path d="M60 0H0V60" class="kb-panel-line"/></pattern>
<radialGradient id="kb-panel-fade" cx="50%" cy="50%" r="60%"><stop offset="0.1" stop-color="#fff"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient>
<mask id="kb-panel-mask"><rect width="1440" height="900" fill="url(#kb-panel-fade)"/></mask>
<filter id="kb-panel-blur" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="90"/></filter>
</defs>
<rect width="1440" height="900" class="kb-panel-ground"/>
<g filter="url(#kb-panel-blur)"><ellipse class="kb-panel-glow" cx="720" cy="430" rx="420" ry="300"/></g>
<g mask="url(#kb-panel-mask)">
<rect width="1440" height="900" fill="url(#kb-panel-fine)"/>
<rect width="1440" height="900" fill="url(#kb-panel-grid)"/>
<path d="M0 450H1440M720 0V900" class="kb-panel-axis"/>
${[120, 240, 360, 1080, 1200, 1320].map(tick).join("")}
</g>
<g class="kb-panel-corners">${corner(390, 90, 1, 1)}${corner(1050, 90, -1, 1)}${corner(390, 810, 1, -1)}${corner(1050, 810, -1, -1)}</g>
</svg>`;
