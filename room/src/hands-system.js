import { Mesh, MeshBasicMaterial, SphereGeometry, createSystem } from '@iwsdk/core';
import { BUBBLE_RADIUS_M, bubbleLook, bubblePlace, createTap } from './hands/bubble.js';
import { createReading, distance, jointIndex, readHand } from './hands/joints.js';
import { HandleSystem } from './handle-system.js';
import { createHandsTalk } from './hands/pinch.js';

const SIDES = ['left', 'right'];

/**
 * Talking with tracked hands: a pinch of thumb and middle finger, held, is the talk button of both hands.
 * In every frame of a visible session it reads each tracked hand's joints (hands/joints.js) and steps the pinch
 * (hands/pinch.js) with them. A session that is not visible, or no session, lets go of the talk. A small bubble floats
 * above each tracked wrist and shows how the talk goes (hands/bubble.js); a tap on it with the other hand's index
 * fingertip is the settings button. The system makes no new objects in a frame.
 */
export class HandsSystem extends createSystem({}) {
  init() {
    this.actions = {};
    this.handsTalk = createHandsTalk((held) => { if (this.actions.talk) this.actions.talk(held); });
    // For each side: the reading kept and filled, whether it is filled in this frame, and where the joints are.
    this.hands = {};
    for (const side of SIDES) {
      this.hands[side] = {
        reading: createReading(), tracked: false, index: null,
        ball: null, place: [0, 0, 0], look: { color: '#9aa0aa', scale: 1 }, state: 'idle', tap: createTap(),
      };
    }
    this.frame = { left: null, right: null };
    this.root = null; // the object the bubbles are on: the grab bar's parent, where the room's places are
  }

  /**
   * A call replaces the actions it names and keeps the others.
   * @param {{ talk?: (held: boolean) => void, state?: () => string, level?: () => number, tap?: () => void }} actions
   *   talk(true) when a talk by hand starts, talk(false) when it ends; state() the bubble's state; level() how loud
   *   the person is, 0 to 1; tap() once for each tap on a bubble
   */
  bind(actions) { this.actions = { ...this.actions, ...actions }; }

  /**
   * What was read of a hand in this frame.
   * @param {'left' | 'right'} side
   * @returns {object | null} the reading of readHand with `select`, or null while the hand is not tracked
   */
  reading(side) {
    const hand = this.hands[side];
    return hand && hand.tracked ? hand.reading : null;
  }

  /**
   * The bubble of a wrist as it is drawn in this frame.
   * @param {'left' | 'right'} side
   * @returns {{ visible: boolean, state: string, position: number[], color: string, scale: number } | null}
   */
  bubble(side) {
    const hand = this.hands[side];
    if (!hand || !hand.ball) return null;
    const { ball } = hand;
    return { visible: ball.visible, state: hand.state, position: ball.position.toArray(), color: hand.look.color, scale: ball.scale.x };
  }

  /** Makes the two bubbles once, as soon as the grab bar is in the scene: plain, unlit and not tone-mapped. */
  makeBubbles() {
    const bar = this.world.getSystem(HandleSystem).bar;
    if (!bar || !bar.parent) return false;
    this.root = bar.parent;
    const geometry = new SphereGeometry(BUBBLE_RADIUS_M, 16, 12);
    for (const side of SIDES) {
      const ball = new Mesh(geometry, new MeshBasicMaterial({ toneMapped: false }));
      ball.visible = false;
      ball.frustumCulled = false;
      this.root.add(ball);
      this.hands[side].ball = ball;
    }
    return true;
  }

  /** Puts each bubble at its wrist, shows how the talk goes on it, and steps the taps. */
  updateBubbles(time) {
    const state = this.actions.state ? this.actions.state() : 'idle';
    const level = this.actions.level ? this.actions.level() : 0;
    const both = this.hands.left.tracked && this.hands.right.tracked;
    for (const side of SIDES) {
      const hand = this.hands[side];
      hand.ball.visible = hand.tracked;
      if (!hand.tracked) { hand.tap.step(NaN); continue; }
      bubblePlace(hand.reading.wrist, hand.reading.up, hand.place);
      bubbleLook(state, level, time, hand.look);
      hand.state = state;
      hand.ball.position.set(hand.place[0], hand.place[1], hand.place[2]);
      hand.ball.scale.setScalar(hand.look.scale);
      hand.ball.material.color.set(hand.look.color);
    }
    for (const side of SIDES) {
      const hand = this.hands[side];
      const other = this.hands[side === 'left' ? 'right' : 'left'];
      if (!both) { hand.tap.step(NaN); continue; }
      if (hand.tap.step(distance(other.reading.indexTip, hand.place)) && this.actions.tap) this.actions.tap();
    }
  }

  /** Whether a talk by hand is running now. */
  get talking() { return this.handsTalk.talking; }

  update(delta, time) {
    if (!this.root) this.makeBubbles();
    const session = this.world.session;
    if (!session || session.visibilityState !== 'visible') {
      for (const side of SIDES) { this.hands[side].tracked = false; this.frame[side] = null; }
      this.handsTalk.reset();
      if (this.root) this.updateBubbles(time);
      return;
    }
    const xr = this.world.input.xr;
    for (const side of SIDES) {
      const hand = this.hands[side];
      const adapter = xr.visualAdapters.hand[side];
      const tracked = !!adapter && adapter.connected && !!adapter.jointTransforms
        && xr.isPrimary('hand', side) && !xr.untrackedPrimary[side];
      if (tracked) {
        if (!hand.tracked || !hand.index) hand.index = jointIndex(adapter.jointSpaces.map((space) => space.jointName));
        if (hand.index) {
          adapter.gripSpace.updateWorldMatrix(true, false);
          readHand(adapter.gripSpace.matrixWorld.elements, adapter.jointTransforms, hand.index, hand.reading);
          hand.reading.select = xr.getSelectState(side).active;
        }
      }
      hand.tracked = tracked && !!hand.index;
      this.frame[side] = hand.tracked ? hand.reading : null;
    }
    this.handsTalk.step(this.frame, time);
    if (this.root) this.updateBubbles(time);
  }
}
