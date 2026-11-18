import {afterEach,describe,expect,it,vi} from 'vitest';
import {positionTelemetry as telemetry} from './telemetryLogger';
import {gpsNavigation} from '../../../test-support/gps-navigation';
vi.mock('@mappedin/mappedin-js',()=>({}));
vi.mock('@mappedin/blue-dot',()=>({}));
vi.mock('../../services/ar-service',()=>({isArFrameVisible:()=>false}));
afterEach(()=>{telemetry.setNavigationRecording(false);vi.useRealTimers();vi.unstubAllGlobals();});
describe('bounded real navigation capture and deterministic replay',()=>{
  it('records uncertainty, corrections, walking, stale fixes and explicit arrival without renewing GPS timestamps',()=>{
    const h=gpsNavigation(30);telemetry.setNavigationRecording(true);
    h.feed(0,{accuracy:2});for(let i=0;i<6;i++)h.feed(4,{accuracy:2});
    h.feed(20,{accuracy:2,ageMs:60000});
    for(let i=0;i<=30;i++)h.feed(i,{accuracy:2});for(let i=0;i<4;i++)h.feed(30,{accuracy:2});
    expect(h.app.confirmNavigationArrival()).toBe(true);
    const capture=telemetry.exportNavigation(),data=JSON.parse(capture);
    expect(Object.keys(data.routes)).toHaveLength(1);
    expect(data.records.some((r:any)=>r.movement.reason==='unusable-observation')).toBe(true);
    expect(data.records.some((r:any)=>r.movement.confidence==='estimated')).toBe(true);
    expect(data.records.at(-1).arrival.status).toBe('candidate');
    expect(data.records.at(-1).displayAlong).toBeGreaterThan(20);
    expect(data.events.at(-1).type).toBe('user-confirmed-arrival');
    expect((telemetry.replayNavigation(capture) as any[]).every(r=>r.matches)).toBe(true);
    const raw=data.records.find((r:any)=>r.movement.reason==='unusable-observation');
    expect(raw.observedAt-raw.raw.timestamp).toBe(60000);
    h.provider.stop();
  });
  it('keeps only 512 observations and replays retained checkpoints after truncation',()=>{
    const h=gpsNavigation();telemetry.setNavigationRecording(true);
    for(let i=0;i<600;i++)h.feed(6);
    const capture=telemetry.exportNavigation(),data=JSON.parse(capture);
    expect(data.records).toHaveLength(512);
    expect(data.records.every((r:any)=>r.progressBefore===0&&r.progressAfter===0&&r.movement.physicalMovementVerified===false)).toBe(true);
    expect((telemetry.replayNavigation(capture) as any[]).every(r=>r.matches)).toBe(true);
    h.provider.stop();
  });
  it('does not retain sessions unless recording is explicitly enabled and rejects other policy versions',()=>{
    const h=gpsNavigation();telemetry.setNavigationRecording(false);h.feed(6);
    expect(JSON.parse(telemetry.exportNavigation()).records).toHaveLength(0);
    expect(telemetry.getSnapshot().navigation?.movement.reason).toBe('initial-position-correction');
    expect(()=>telemetry.replayNavigation('{"schemaVersion":2,"policyVersion":1,"records":[]}')).toThrow('Unsupported navigation capture');
    h.provider.stop();
  });
});
