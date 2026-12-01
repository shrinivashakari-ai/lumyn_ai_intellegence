/**
 * Reusable playback controller (Phase 7).
 * Play / Pause / Resume / Loop / Speed / Frame stepping / time sync.
 * No API coupling — operates on frame indices only.
 */

import { PLAYBACK_BASE_TICK_MS } from './constants';

/**
 * @typedef {object} PlaybackControllerOptions
 * @property {number} [frameCount]
 * @property {number} [speed]
 * @property {boolean} [loop]
 * @property {number} [initialIndex]
 * @property {(state: object) => void} [onChange]
 */

/**
 * @param {PlaybackControllerOptions} [options]
 */
export function createPlaybackController(options = {}) {
  let frameCount = Math.max(0, Number(options.frameCount) || 0);
  let speed = Number(options.speed) > 0 ? Number(options.speed) : 1;
  let loop = options.loop !== false;
  let index = clampIndex(options.initialIndex || 0, frameCount);
  let playing = false;
  let timerId = null;
  const listeners = new Set();

  if (typeof options.onChange === 'function') {
    listeners.add(options.onChange);
  }

  function clampIndex(i, count) {
    if (count <= 0) return 0;
    return Math.max(0, Math.min(count - 1, Math.floor(i)));
  }

  function getState() {
    return {
      index,
      frameCount,
      playing,
      speed,
      loop,
      atStart: index <= 0,
      atEnd: frameCount <= 0 || index >= frameCount - 1,
    };
  }

  function emit() {
    const state = getState();
    listeners.forEach((fn) => {
      try {
        fn(state);
      } catch {
        /* ignore listener errors */
      }
    });
  }

  function clearTimer() {
    if (timerId != null) {
      clearTimeout(timerId);
      timerId = null;
    }
  }

  function scheduleNext() {
    clearTimer();
    if (!playing || frameCount <= 0) return;
    const delay = PLAYBACK_BASE_TICK_MS / speed;
    timerId = setTimeout(() => {
      step(1);
    }, delay);
  }

  function step(delta) {
    if (frameCount <= 0) {
      playing = false;
      clearTimer();
      emit();
      return getState();
    }

    let next = index + delta;
    if (next >= frameCount) {
      if (loop) {
        next = 0;
      } else {
        next = frameCount - 1;
        playing = false;
        clearTimer();
        index = next;
        emit();
        return getState();
      }
    } else if (next < 0) {
      next = loop ? frameCount - 1 : 0;
    }

    index = next;
    emit();
    if (playing) scheduleNext();
    return getState();
  }

  return {
    getState,
    subscribe(fn) {
      if (typeof fn !== 'function') return () => {};
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    play() {
      if (frameCount <= 0) return getState();
      if (!playing && index >= frameCount - 1 && !loop) {
        index = 0;
      }
      playing = true;
      emit();
      scheduleNext();
      return getState();
    },
    pause() {
      playing = false;
      clearTimer();
      emit();
      return getState();
    },
    toggle() {
      return playing ? this.pause() : this.play();
    },
    resume() {
      return this.play();
    },
    seek(nextIndex) {
      index = clampIndex(nextIndex, frameCount);
      emit();
      if (playing) scheduleNext();
      return getState();
    },
    next() {
      return step(1);
    },
    prev() {
      return step(-1);
    },
    setSpeed(nextSpeed) {
      const n = Number(nextSpeed);
      if (Number.isFinite(n) && n > 0) speed = n;
      if (playing) scheduleNext();
      emit();
      return getState();
    },
    setLoop(nextLoop) {
      loop = Boolean(nextLoop);
      emit();
      return getState();
    },
    setFrameCount(count) {
      frameCount = Math.max(0, Number(count) || 0);
      index = clampIndex(index, frameCount);
      if (frameCount === 0) {
        playing = false;
        clearTimer();
      }
      emit();
      return getState();
    },
    destroy() {
      playing = false;
      clearTimer();
      listeners.clear();
    },
  };
}
