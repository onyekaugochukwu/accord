import { socket } from './socket';

/** What the server says about a huddle. */
export interface HuddleState {
  channelId: string;
  startedAt: number | null;
  people: { userId: string; muted: boolean; video: boolean; screen: boolean; joinedAt: number }[];
  max: number;
}

export interface Peer {
  userId: string;
  /** Their microphone. */
  stream: MediaStream;
  /** Video arrives on its own streams; the labels say which is the camera and which the screen. */
  video: Map<string, MediaStream>;
  labels: { camera?: string; screen?: string };
  connection: RTCPeerConnection;
  state: RTCPeerConnectionState;
}

type Signal =
  | { description: RTCSessionDescriptionInit }
  | { candidate: RTCIceCandidateInit }
  | { labels: { camera?: string; screen?: string } };

/** The camera or screen stream a peer is sending, if any. */
export function peerVideo(peer: Peer, kind: 'camera' | 'screen'): MediaStream | null {
  const live = [...peer.video.entries()].filter(([, stream]) => stream.getVideoTracks().some((t) => t.readyState === 'live'));
  const id = peer.labels[kind];
  if (id) return live.find(([key]) => key === id)?.[1] ?? null;
  // Before the labels arrive, any video counts as a camera.
  return kind === 'camera' ? (live.find(([key]) => key !== peer.labels.screen)?.[1] ?? null) : null;
}

/**
 * One live huddle in this tab. Everyone connects to everyone (a mesh), using "perfect negotiation" so
 * either side can change what it sends (camera on, screen share) without the two offers colliding.
 */
export class HuddleCall {
  readonly channelId: string;
  readonly me: string;
  local: MediaStream | null = null;
  screen: MediaStream | null = null;
  camera: MediaStream | null = null;
  muted = false;
  peers = new Map<string, Peer>();
  private ice: RTCIceServer[] = [];
  private relayOnly = false;
  private listeners = new Set<() => void>();
  private makingOffer = new Map<string, boolean>();
  private ignoreOffer = new Map<string, boolean>();
  private pendingCandidates = new Map<string, RTCIceCandidateInit[]>();
  private closed = false;
  private retries = new Map<string, number>();

  constructor(channelId: string, me: string) {
    this.channelId = channelId;
    this.me = me;
  }

  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private changed() {
    for (const listener of this.listeners) listener();
  }

  /** Asks for the microphone, then joins. Throws a readable message on failure. */
  async start(): Promise<void> {
    try {
      this.local = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        video: false,
      });
    } catch (error) {
      const name = (error as DOMException)?.name;
      if (name === 'NotAllowedError') throw new Error('Allow microphone access to join the huddle.');
      if (name === 'NotFoundError') throw new Error('No microphone was found on this device.');
      throw new Error('The microphone could not be started.');
    }
    socket.on('huddle:signal', this.onSignal);
    socket.on('huddle:left', this.onLeft);
    socket.on('connect', this.onReconnect);
    await this.join();
  }

  private async join(): Promise<void> {
    const reply = await new Promise<{ error?: string; iceServers?: RTCIceServer[]; relayOnly?: boolean; peers?: string[] }>((resolve) =>
      socket.timeout(10_000).emit('huddle:join', { channelId: this.channelId, media: { muted: this.muted, video: Boolean(this.camera) } }, (err: unknown, value: never) =>
        resolve(err ? { error: 'The huddle could not be reached. Check your connection.' } : value),
      ),
    );
    if (reply.error) {
      this.stopTracks();
      this.detach();
      throw new Error(reply.error);
    }
    this.ice = reply.iceServers ?? [];
    this.relayOnly = Boolean(reply.relayOnly);
    for (const userId of reply.peers ?? []) this.connect(userId);
    this.changed();
  }

  private onReconnect = () => {
    if (this.closed) return;
    for (const peer of this.peers.values()) peer.connection.close();
    this.peers.clear();
    void this.join().catch(() => this.leave());
  };

  private polite(other: string) {
    return this.me < other;
  }

  private send(to: string, data: Signal) {
    socket.emit('huddle:signal', { channelId: this.channelId, to, data });
  }

  private connect(userId: string): Peer {
    const existing = this.peers.get(userId);
    if (existing) return existing;
    const connection = new RTCPeerConnection({ iceServers: this.ice, iceTransportPolicy: this.relayOnly ? 'relay' : 'all' });
    const peer: Peer = { userId, connection, stream: new MediaStream(), video: new Map(), labels: {}, state: connection.connectionState };
    this.peers.set(userId, peer);
    for (const [track, stream] of this.outgoingTracks()) connection.addTrack(track, stream);
    this.send(userId, { labels: this.labels() });

    connection.onnegotiationneeded = async () => {
      try {
        this.makingOffer.set(userId, true);
        await connection.setLocalDescription();
        this.send(userId, { description: connection.localDescription!.toJSON() });
      } catch (error) {
        console.warn('[huddle] offer failed', error);
      } finally {
        this.makingOffer.set(userId, false);
      }
    };
    connection.onicecandidate = ({ candidate }) => {
      if (candidate) this.send(userId, { candidate: candidate.toJSON() });
    };
    connection.ontrack = ({ track, streams }) => {
      let home = peer.stream;
      if (track.kind === 'video') {
        const id = streams[0]?.id ?? track.id;
        home = peer.video.get(id) ?? new MediaStream();
        peer.video.set(id, home);
      }
      home.addTrack(track);
      track.onended = () => {
        home.removeTrack(track);
        this.changed();
      };
      track.onmute = () => this.changed();
      track.onunmute = () => this.changed();
      this.changed();
    };
    connection.onconnectionstatechange = () => {
      peer.state = connection.connectionState;
      // A dropped link gets a fresh start, a few times, before we give up on it.
      if (connection.connectionState === 'failed') {
        const tries = (this.retries.get(userId) ?? 0) + 1;
        this.retries.set(userId, tries);
        if (tries <= 3) connection.restartIce();
      }
      if (connection.connectionState === 'connected') this.retries.set(userId, 0);
      this.changed();
    };
    this.changed();
    return peer;
  }

  private onSignal = async (payload: { channelId: string; from: string; data: Signal }) => {
    if (payload.channelId !== this.channelId || this.closed) return;
    const userId = payload.from;
    const peer = this.peers.get(userId) ?? this.connect(userId);
    const pc = peer.connection;
    try {
      if ('description' in payload.data) {
        const description = payload.data.description;
        const collision = description.type === 'offer' && (this.makingOffer.get(userId) || pc.signalingState !== 'stable');
        const ignore = !this.polite(userId) && collision;
        this.ignoreOffer.set(userId, ignore);
        if (ignore) return;
        await pc.setRemoteDescription(description);
        for (const candidate of this.pendingCandidates.get(userId) ?? []) await pc.addIceCandidate(candidate).catch(() => undefined);
        this.pendingCandidates.delete(userId);
        if (description.type === 'offer') {
          await pc.setLocalDescription();
          this.send(userId, { description: pc.localDescription!.toJSON() });
        }
      } else if ('labels' in payload.data) {
        peer.labels = payload.data.labels ?? {};
        this.changed();
      } else if ('candidate' in payload.data) {
        if (!pc.remoteDescription) {
          this.pendingCandidates.set(userId, [...(this.pendingCandidates.get(userId) ?? []), payload.data.candidate]);
          return;
        }
        await pc.addIceCandidate(payload.data.candidate).catch((error) => {
          if (!this.ignoreOffer.get(userId)) throw error;
        });
      }
    } catch (error) {
      console.warn('[huddle] signal failed', error);
    }
  };

  private onLeft = (payload: { channelId: string; userId: string }) => {
    if (payload.channelId !== this.channelId) return;
    const peer = this.peers.get(payload.userId);
    peer?.connection.close();
    this.peers.delete(payload.userId);
    this.changed();
  };

  private outgoingTracks(): [MediaStreamTrack, MediaStream][] {
    const list: [MediaStreamTrack, MediaStream][] = [];
    for (const stream of [this.local, this.camera, this.screen]) {
      if (!stream) continue;
      for (const track of stream.getTracks()) if (track.kind === 'audio' ? stream === this.local : true) list.push([track, stream]);
    }
    return list;
  }

  private labels() {
    return { camera: this.camera?.id, screen: this.screen?.id };
  }

  /** Adds or removes a track on every connection; renegotiation follows by itself. */
  private publish(track: MediaStreamTrack | null, previous: MediaStreamTrack | null, stream: MediaStream | null) {
    for (const [userId, { connection }] of this.peers) {
      const sender = previous ? connection.getSenders().find((s) => s.track === previous) : null;
      if (sender) connection.removeTrack(sender);
      if (track && stream) connection.addTrack(track, stream);
      this.send(userId, { labels: this.labels() });
    }
  }

  setMuted(muted: boolean) {
    this.muted = muted;
    for (const track of this.local?.getAudioTracks() ?? []) track.enabled = !muted;
    socket.emit('huddle:media', { channelId: this.channelId, muted });
    this.changed();
  }

  async setCamera(on: boolean) {
    if (on && !this.camera) {
      try {
        this.camera = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 20 } } });
      } catch {
        throw new Error('The camera could not be started. Check that this site may use it.');
      }
      this.publish(this.camera.getVideoTracks()[0]!, null, this.camera);
    } else if (!on && this.camera) {
      const track = this.camera.getVideoTracks()[0] ?? null;
      for (const t of this.camera.getTracks()) t.stop();
      this.camera = null;
      this.publish(null, track, null);
    }
    socket.emit('huddle:media', { channelId: this.channelId, video: Boolean(this.camera) });
    this.changed();
  }

  get canShareScreen() {
    return typeof navigator.mediaDevices?.getDisplayMedia === 'function';
  }

  async setScreen(on: boolean) {
    if (on && !this.screen) {
      try {
        this.screen = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: 15 } }, audio: false });
      } catch {
        return; // The person cancelled the picker.
      }
      const track = this.screen.getVideoTracks()[0]!;
      track.contentHint = 'detail';
      track.onended = () => void this.setScreen(false);
      this.publish(track, null, this.screen);
    } else if (!on && this.screen) {
      const track = this.screen.getVideoTracks()[0] ?? null;
      for (const t of this.screen.getTracks()) t.stop();
      this.screen = null;
      this.publish(null, track, null);
    }
    socket.emit('huddle:media', { channelId: this.channelId, screen: Boolean(this.screen) });
    this.changed();
  }

  private stopTracks() {
    for (const stream of [this.local, this.camera, this.screen]) for (const track of stream?.getTracks() ?? []) track.stop();
  }

  private detach() {
    socket.off('huddle:signal', this.onSignal);
    socket.off('huddle:left', this.onLeft);
    socket.off('connect', this.onReconnect);
  }

  leave() {
    if (this.closed) return;
    this.closed = true;
    socket.emit('huddle:leave', { channelId: this.channelId });
    for (const peer of this.peers.values()) peer.connection.close();
    this.peers.clear();
    this.stopTracks();
    this.detach();
    this.changed();
  }
}

/** Measures how loud a stream is, for the "speaking" ring. */
export function watchLevel(stream: MediaStream, onLevel: (speaking: boolean) => void): () => void {
  if (!stream.getAudioTracks().length) return () => undefined;
  const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return () => undefined;
  const ctx = new AudioCtx();
  const source = ctx.createMediaStreamSource(stream);
  const analyser = ctx.createAnalyser();
  analyser.fftSize = 512;
  source.connect(analyser);
  const data = new Uint8Array(analyser.fftSize);
  let speaking = false;
  let quietSince = 0;
  const timer = window.setInterval(() => {
    analyser.getByteTimeDomainData(data);
    let sum = 0;
    for (const value of data) sum += (value - 128) ** 2;
    const loud = Math.sqrt(sum / data.length) > 6;
    const t = performance.now();
    if (loud) quietSince = t;
    const next = loud || t - quietSince < 300;
    if (next !== speaking) {
      speaking = next;
      onLevel(speaking);
    }
  }, 120);
  return () => {
    window.clearInterval(timer);
    source.disconnect();
    void ctx.close();
  };
}
