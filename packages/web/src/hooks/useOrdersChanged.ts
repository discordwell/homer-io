import { useEffect, useRef } from 'react';
import { useSocket } from './useSocket.js';

/** Calls back when orders came in or changed, whoever did it. Several changes at once count as one. */
export function useOrdersChanged(onChange: () => void) {
  const socket = useSocket();
  const latest = useRef(onChange);
  useEffect(() => { latest.current = onChange; });
  useEffect(() => {
    if (!socket) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const heard = () => { clearTimeout(timer); timer = setTimeout(() => latest.current(), 300); };
    socket.on('orders:changed', heard);
    return () => { clearTimeout(timer); socket.off('orders:changed', heard); };
  }, [socket]);
}
