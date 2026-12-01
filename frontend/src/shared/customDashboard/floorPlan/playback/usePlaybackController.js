/**
 * React hook wrapping createPlaybackController (Phase 7).
 */

import { useEffect, useRef, useState } from 'react';
import { createPlaybackController } from './playbackController';

/**
 * @param {{ frameCount: number, speed?: number, loop?: boolean, autoPlay?: boolean, initialIndex?: number }} options
 */
export function usePlaybackController(options) {
  const {
    frameCount = 0,
    speed = 1,
    loop = false,
    autoPlay = false,
    initialIndex = 0,
  } = options || {};

  const controllerRef = useRef(null);
  const initialIndexRef = useRef(initialIndex);
  initialIndexRef.current = initialIndex;

  const [state, setState] = useState({
    index: 0,
    frameCount: 0,
    playing: false,
    speed: 1,
    loop: false,
    atStart: true,
    atEnd: true,
  });

  useEffect(() => {
    const controller = createPlaybackController({
      frameCount,
      speed,
      loop,
      initialIndex: initialIndexRef.current,
      onChange: setState,
    });
    controllerRef.current = controller;
    setState(controller.getState());
    if (autoPlay && frameCount > 0) {
      controller.play();
    }
    return () => {
      controller.destroy();
      controllerRef.current = null;
    };
    // Recreate when frame set identity changes; speed/loop sync below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [frameCount]);

  useEffect(() => {
    controllerRef.current?.setSpeed(speed);
  }, [speed]);

  useEffect(() => {
    controllerRef.current?.setLoop(loop);
  }, [loop]);

  return {
    state,
    play: () => controllerRef.current?.play(),
    pause: () => controllerRef.current?.pause(),
    toggle: () => controllerRef.current?.toggle(),
    seek: (i) => controllerRef.current?.seek(i),
    next: () => controllerRef.current?.next(),
    prev: () => controllerRef.current?.prev(),
    setSpeed: (s) => controllerRef.current?.setSpeed(s),
    setLoop: (l) => controllerRef.current?.setLoop(l),
  };
}
