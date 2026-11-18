import type { AppState } from '../types';
import { escapeHtml } from './escape-html';
export function canConfirmArrival(state: Pick<AppState,'route'|'arrivalQualification'|'routeSimulationComplete'>): boolean {
  const evidence=state.arrivalQualification;
  return !state.routeSimulationComplete && !!state.route && evidence?.status==='candidate' &&
    evidence.routeId===state.route.routeId && evidence.routeVersion===state.route.routeVersion;
}
export function renderArrivalConfirmation(state: Pick<AppState,'route'|'arrivalQualification'|'routeSimulationComplete'>): string {
  return `<section id="route-arrival-confirmation" class="route-arrival-confirmation" ${canConfirmArrival(state)?'':'hidden'} aria-label="Confirm your arrival">
    <p>Are you at <strong id="arrival-confirmation-destination">${escapeHtml(state.route?.destinationName || 'your destination')}</strong>?</p>
    <p>Your location is estimated. Check your surroundings before confirming.</p>
    <button type="button" id="confirm-route-arrival-btn" class="primary-btn">Yes, I’m here</button>
  </section>`;
}
