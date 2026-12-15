import { renderBrandLogo } from './brand';

/**
 * Decorative desktop companion for the welcome and sign-in screens: the
 * onboarding orbit (people around a venue pin) plus a short route, drawn
 * with the app's own palette. Hidden below 1024px and from assistive tech.
 */
export function renderDesktopStage(): string {
  return `<aside class="desktop-stage" aria-hidden="true">
    <div class="desktop-stage-brand">
      ${renderBrandLogo('horizontal', { height: 30, className: 'desktop-stage-logo' })}
    </div>

    <div class="desktop-stage-orbit">
      <svg viewBox="0 0 600 600" fill="none" xmlns="http://www.w3.org/2000/svg">
        <g stroke="#c7cad1" stroke-width="2" stroke-dasharray="8 10">
          <circle cx="300" cy="300" r="110" />
          <circle cx="300" cy="300" r="190" />
          <circle cx="300" cy="300" r="270" />
        </g>
        <path d="M154 422H232V364H300" style="stroke: var(--brand-orange)" stroke-width="5" stroke-linecap="round" stroke-linejoin="round" stroke-dasharray="0.5 12" />
        <g stroke="#fff" stroke-width="4">
          <circle cx="384" cy="229" r="13" fill="#15151f" />
          <circle cx="121" cy="235" r="16" fill="#3a5ba0" />
          <circle cx="479" cy="365" r="11" fill="#2e9e68" />
          <circle cx="435" cy="66" r="12" fill="#15151f" />
          <circle cx="186" cy="55" r="9" fill="#2e9e68" />
          <circle cx="554" cy="392" r="10" fill="#3a5ba0" />
          <circle cx="46" cy="392" r="8" fill="#15151f" />
          <circle cx="366" cy="533" r="12" fill="#2e9e68" />
        </g>
        <circle cx="154" cy="422" r="24" fill="#3a5ba0" fill-opacity=".16" />
        <circle cx="154" cy="422" r="10" fill="#3a5ba0" stroke="#fff" stroke-width="4" />
      </svg>
      <div class="desktop-stage-pin"><img src="/onboarding/map-pin-logo.svg" alt="" width="44" height="44" /></div>
      <span class="desktop-stage-chip desktop-stage-chip--people"><i style="background:#2e9e68"></i>24 people here now</span>
      <span class="desktop-stage-chip desktop-stage-chip--route"><i style="background:#3a5ba0"></i>Gate B · 3 min walk</span>
      <span class="desktop-stage-chip desktop-stage-chip--live"><i style="background:var(--brand-orange)"></i>Live · Short queue at the café</span>
    </div>

    <div class="desktop-stage-copy">
      <h2>The venue, alive around you.</h2>
      <p>Directions indoors, what the crowd is saying and the people nearby, all in one place.</p>
    </div>
  </aside>`;
}
