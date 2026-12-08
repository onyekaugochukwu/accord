import { io } from 'socket.io-client';

export const socket = io({
  path: '/socket.io',
  autoConnect: false,
  withCredentials: true,
});

export function connectSocket(): void {
  if (!socket.connected) socket.connect();
}

export function disconnectSocket(): void {
  if (socket.connected) socket.disconnect();
}
