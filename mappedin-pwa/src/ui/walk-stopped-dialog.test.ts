import { describe, expect, it } from 'vitest';
import { renderWalkStoppedDialog, WALK_STOPPED_DIALOG_COPY } from './walk-stopped-dialog';

describe('walk stopped dialog', () => {
  it.each(['motion-unavailable', 'gps-failure'] as const)('explains %s and offers only a reset', reason => {
    const html = renderWalkStoppedDialog(reason);
    expect(html).toContain(WALK_STOPPED_DIALOG_COPY[reason].title.replace("'", '&#39;'));
    expect(html).toContain('role="alertdialog"');
    expect(html.match(/<button/g)).toHaveLength(1);
    expect(html).toContain('id="walk-stopped-dialog-reset-btn"');
    // No tap-outside dismiss: the backdrop carries no action id.
    expect(html).not.toMatch(/arrival-dialog-backdrop[^>]*\bid=/);
  });

  it('asks for motion access, not location, when steps are unavailable', () => {
    expect(renderWalkStoppedDialog('motion-unavailable')).toContain('Motion access needed');
    expect(renderWalkStoppedDialog('motion-unavailable')).not.toMatch(/sky|GPS/);
  });
});
