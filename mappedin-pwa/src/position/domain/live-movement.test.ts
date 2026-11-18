import { describe, expect, it } from 'vitest';
import { LiveMovementPolicy } from './live-movement';
import { offset } from '../../../test-support/committed-route-fixture';
import type { FplacesPositionFrame } from '../types';
const origin={latitude:0,longitude:0};
function testPolicy() {
  const policy=new LiveMovementPolicy(); let time=100000;
  const feed=(along:number, options:{accuracy?:number;east?:number;seconds?:number;age?:number;speed?:number|null;projected?:number;residual?:number}={})=>{
    time+=(options.seconds??1)*1000;
    const raw:FplacesPositionFrame={...offset(origin,{east:options.east??0,north:along}),accuracy:options.accuracy??2,
      timestamp:time-(options.age??0),source:'gps',speedMps:options.speed??null};
    return policy.observe(raw,options.projected??along,options.residual??0,time,200);
  };
  return {policy,feed};
}
describe('evidence-aware estimated route movement',()=>{
  it.each([1.2,.2])('advances genuine %s m/s walking without treating it as verified movement',speed=>{
    const {feed}=testPolicy(); let result=feed(0);
    for(let i=1;i<=60;i++) result=feed(i*speed);
    expect(result.acceptedAlongMeters).toBeGreaterThan(60*speed-4);
    expect(result.acceptedAlongMeters).toBeLessThanOrEqual(60*speed);
    expect(result.physicalMovementVerified).toBe(false);
  });
  it('holds a pause and resumes without replaying an outstanding correction',()=>{
    const {feed}=testPolicy(); let result=feed(0);
    for(let i=1;i<=12;i++) result=feed(i);
    const before=result.acceptedAlongMeters;
    for(let i=0;i<20;i++) expect(feed(12).acceptedAlongMeters).toBe(before);
    for(let i=13;i<=24;i++) result=feed(i);
    expect(result.acceptedAlongMeters).toBeGreaterThan(before+8);
  });
  it('accepts a coherent reversal as a decrease in accepted along metres',()=>{
    const {feed}=testPolicy(); let result=feed(0);
    for(let i=1;i<=30;i++) result=feed(i);
    const before=result.acceptedAlongMeters;
    for(let i=29;i>=15;i--) result=feed(i);
    expect(result.acceptedAlongMeters).toBeLessThan(before-10);
  });
  it('rebases persistent jumps as corrections without consuming them as walking',()=>{
    const {feed}=testPolicy(); feed(0);
    for(let i=0;i<15;i++) expect(feed(50).acceptedAlongMeters).toBe(0);
    let result=feed(51);
    for(let i=52;i<=65;i++) result=feed(i);
    expect(result.acceptedAlongMeters).toBeGreaterThan(10); expect(result.acceptedAlongMeters).toBeLessThan(16);
  });
  it('holds alternating forward/backward noise instead of summing its absolute distance',()=>{
    const {feed}=testPolicy(); feed(0);
    for(let i=0;i<200;i++) expect(feed(i%2?3:-3,{accuracy:6}).acceptedAlongMeters).toBe(0);
  });
  it('rejects a far route segment selected from a nearby parallel corridor',()=>{
    const {feed}=testPolicy(); feed(0);
    for(let i=0;i<12;i++) expect(feed(.2,{projected:80,accuracy:2}).acceptedAlongMeters).toBe(0);
  });
  it('does not count displacement across an outage or stale observation',()=>{
    const {feed}=testPolicy(); feed(0);
    expect(feed(20,{age:60000}).acceptedAlongMeters).toBe(0);
    expect(feed(20,{seconds:30}).reason).toBe('reacquisition-correction');
    expect(feed(20).acceptedAlongMeters).toBe(0);
  });
  it('does not unlock movement from a sudden accuracy improvement',()=>{
    const {feed}=testPolicy(); feed(0,{accuracy:12});
    for(let i=0;i<15;i++) expect(feed(5,{accuracy:2}).acceptedAlongMeters).toBe(0);
  });
  it('represents movement as uncertain when reported speed contradicts displacement',()=>{
    const {feed}=testPolicy(); feed(0);
    for(let i=1;i<=30;i++) {
      const result=feed(i,{speed:0}); expect(result.acceptedAlongMeters).toBe(0); expect(result.confidence).toBe('unknown');
    }
  });
  it('holds broad or cross-track-uncertain GPS fixes',()=>{
    const {feed}=testPolicy(); feed(0);
    for(let i=1;i<=30;i++) expect(feed(i,{accuracy:30}).acceptedAlongMeters).toBe(0);
    for(let i=31;i<=50;i++) expect(feed(i,{residual:15}).acceptedAlongMeters).toBe(0);
  });
});
