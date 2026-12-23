import { useCallback, useEffect, useRef, useState } from 'react';
import { useI18n } from '../i18n';
import { HuddleCall, peerVideo, watchLevel, type HuddleState } from '../lib/huddle';
import { socket } from '../lib/socket';
import type { User } from '../types';
import { Avatar } from './Avatar';
import { Icon } from './Icon';

/** Active huddles the person can see, and the one they are in. */
export function useHuddles(me: User, onNotice: (text: string, kind?: 'info' | 'warn' | 'success') => void) {
  const [huddles, setHuddles] = useState<Record<string, HuddleState>>({});
  const [call, setCall] = useState<HuddleCall | null>(null);
  const [, setVersion] = useState(0);
  const [joining, setJoining] = useState<string | null>(null);

  useEffect(() => {
    const onState = (state: HuddleState) =>
      setHuddles((current) => {
        const next = { ...current };
        if (state.people.length) next[state.channelId] = state;
        else delete next[state.channelId];
        return next;
      });
    const load = () =>
      socket.emit('huddle:list', {}, (reply: { huddles: HuddleState[] }) =>
        setHuddles(Object.fromEntries((reply?.huddles ?? []).map((h) => [h.channelId, h]))),
      );
    socket.on('huddle:state', onState);
    socket.on('connect', load);
    if (socket.connected) load();
    return () => {
      socket.off('huddle:state', onState);
      socket.off('connect', load);
    };
  }, []);

  useEffect(() => {
    if (!call) return;
    const off = call.onChange(() => setVersion((v) => v + 1));
    const onElsewhere = (payload: { channelId: string }) => {
      if (payload.channelId !== call.channelId) return;
      call.leave();
      setCall(null);
      onNotice('You joined this huddle on another device or tab.', 'info');
    };
    socket.on('huddle:ended-here', onElsewhere);
    const beforeUnload = () => call.leave();
    window.addEventListener('pagehide', beforeUnload);
    return () => {
      off();
      socket.off('huddle:ended-here', onElsewhere);
      window.removeEventListener('pagehide', beforeUnload);
    };
  }, [call, onNotice]);

  const join = useCallback(
    async (channelId: string): Promise<HuddleCall | null> => {
      if (call?.channelId === channelId) return call;
      if (call) call.leave();
      setJoining(channelId);
      const next = new HuddleCall(channelId, me.id);
      try {
        await next.start();
        setCall(next);
        return next;
      } catch (error) {
        setCall(null);
        onNotice((error as Error).message, 'warn');
        return null;
      } finally {
        setJoining(null);
      }
    },
    [call, me.id, onNotice],
  );

  const leave = useCallback(() => {
    call?.leave();
    setCall(null);
  }, [call]);

  return { huddles, call, join, leave, joining };
}

/** The button in a channel header: start, join or show that you are in it. */
export function HuddleButton({
  state,
  inCall,
  joining,
  onJoin,
}: {
  state: HuddleState | undefined;
  inCall: boolean;
  joining: boolean;
  onJoin: () => void;
}) {
  const { t } = useI18n();
  const count = state?.people.length ?? 0;
  if (inCall) {
    return (
      <span className="huddle-chip in" title={t('huddle.inThis')}>
        <Icon name="headphones" size={15} /> {t('huddle.in')}
      </span>
    );
  }
  if (count) {
    const full = count >= (state?.max ?? 4);
    return (
      <button className="huddle-chip live" onClick={onJoin} disabled={joining || full} title={full ? t('huddle.full') : t('huddle.join')}>
        <Icon name="headphones" size={15} /> {full ? t('huddle.fullShort') : t('huddle.joinCount', { count })}
      </button>
    );
  }
  return (
    <button className="icon-btn" onClick={onJoin} disabled={joining} title={t('huddle.start')} aria-label={t('huddle.start')}>
      <Icon name="headphones" size={18} />
    </button>
  );
}

function VideoView({ stream, muted = true, className = '' }: { stream: MediaStream; muted?: boolean; className?: string }) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    if (ref.current && ref.current.srcObject !== stream) ref.current.srcObject = stream;
  }, [stream]);
  return <video ref={ref} className={className} autoPlay playsInline muted={muted} />;
}

function AudioOut({ stream }: { stream: MediaStream }) {
  const ref = useRef<HTMLAudioElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (el.srcObject !== stream) el.srcObject = stream;
    void el.play().catch(() => undefined);
  }, [stream]);
  return <audio ref={ref} autoPlay />;
}

function useSpeaking(stream: MediaStream | null, live: boolean): boolean {
  const [speaking, setSpeaking] = useState(false);
  const tracks = stream?.getAudioTracks().length ?? 0;
  useEffect(() => {
    if (!stream || !live || !tracks) {
      setSpeaking(false);
      return;
    }
    return watchLevel(stream, setSpeaking);
  }, [stream, live, tracks]);
  return speaking;
}

function Person({
  user,
  name,
  audio,
  camera,
  muted,
  connecting,
  isMe,
}: {
  user: User | undefined;
  name: string;
  audio: MediaStream | null;
  camera: MediaStream | null;
  muted: boolean;
  connecting: boolean;
  isMe: boolean;
}) {
  const { t } = useI18n();
  const speaking = useSpeaking(audio, !muted);
  return (
    <div className={`huddle-person ${speaking ? 'speaking' : ''} ${camera ? 'has-video' : ''}`} title={name}>
      {camera ? (
        <VideoView stream={camera} className={isMe ? 'mirror' : ''} />
      ) : (
        <Avatar name={name} avatar={user?.avatar ?? null} size={44} />
      )}
      <span className="huddle-name">
        {muted ? <Icon name="mic-off" size={12} /> : null}
        {isMe ? t('huddle.you') : name.split(' ')[0]}
        {connecting ? <span className="huddle-dots" aria-label={t('huddle.connecting')}>…</span> : null}
      </span>
    </div>
  );
}

/** The floating huddle panel: who is here, who is talking, and the controls. */
export function HuddlePanel({
  call,
  state,
  users,
  me,
  channelLabel,
  onOpenChannel,
  onLeave,
  onNotice,
}: {
  call: HuddleCall;
  state: HuddleState | undefined;
  users: User[];
  me: User;
  channelLabel: string;
  onOpenChannel: () => void;
  onLeave: () => void;
  onNotice: (text: string, kind?: 'info' | 'warn' | 'success') => void;
}) {
  const { t } = useI18n();
  const [stage, setStage] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    const timer = window.setInterval(() => setElapsed(state?.startedAt ? Date.now() - state.startedAt : 0), 1000);
    return () => window.clearInterval(timer);
  }, [state?.startedAt]);

  const peers = [...call.peers.values()];
  const shared = peers.map((peer) => ({ peer, screen: peerVideo(peer, 'screen') })).find((entry) => entry.screen);
  const sharing = shared?.screen ?? call.screen;
  const anyVideo = Boolean(sharing || call.camera || peers.some((peer) => peerVideo(peer, 'camera')));
  // Someone starting to share opens the big view once.
  const sharedId = shared?.peer.userId ?? null;
  const seen = useRef<string | null>(null);
  useEffect(() => {
    if (sharedId && seen.current !== sharedId) setStage(true);
    seen.current = sharedId;
  }, [sharedId]);

  const name = (id: string) => users.find((u) => u.id === id)?.name ?? t('huddle.someone');
  const flags = (id: string) => state?.people.find((p) => p.userId === id);
  const mm = Math.floor(elapsed / 60000);
  const ss = Math.floor((elapsed % 60000) / 1000);

  const people = (
    <div className="huddle-people">
      <Person user={me} name={me.name} audio={call.local} camera={call.camera} muted={call.muted} connecting={false} isMe />
      {peers.map((peer) => (
        <Person
          key={peer.userId}
          user={users.find((u) => u.id === peer.userId)}
          name={name(peer.userId)}
          audio={peer.stream}
          camera={peerVideo(peer, 'camera')}
          muted={Boolean(flags(peer.userId)?.muted)}
          connecting={peer.state !== 'connected'}
          isMe={false}
        />
      ))}
    </div>
  );

  const run = (action: () => Promise<void> | void) => () => {
    void Promise.resolve(action()).catch((error: Error) => onNotice(error.message, 'warn'));
  };

  return (
    <>
      {peers.map((peer) => (
        <AudioOut key={peer.userId} stream={peer.stream} />
      ))}
      {stage && anyVideo ? (
        <div className="huddle-stage" role="dialog" aria-label={t('huddle.stage')}>
          <div className="huddle-stage-main">
            {sharing ? (
              <>
                <VideoView stream={sharing} className="huddle-screen" />
                <span className="huddle-caption">
                  {shared ? t('huddle.sharing', { name: name(shared.peer.userId) }) : t('huddle.youShare')}
                </span>
              </>
            ) : (
              <div className="huddle-grid">{people}</div>
            )}
          </div>
          {sharing ? <div className="huddle-stage-strip">{people}</div> : null}
          <button className="huddle-stage-close" onClick={() => setStage(false)}>
            {t('huddle.shrink')}
          </button>
        </div>
      ) : null}
      <section className="huddle-panel" aria-label={t('huddle.panel')}>
        <div className="huddle-head">
          <button className="huddle-where" onClick={onOpenChannel} title={t('huddle.openChat')}>
            <Icon name="headphones" size={15} />
            <span className="huddle-where-name">{channelLabel}</span>
          </button>
          <span className="huddle-time">
            {mm}:{String(ss).padStart(2, '0')}
          </span>
        </div>
        {people}
        <div className="huddle-controls">
          <button
            className={`huddle-ctl ${call.muted ? 'off' : ''}`}
            onClick={() => call.setMuted(!call.muted)}
            aria-pressed={call.muted}
            title={call.muted ? t('huddle.unmute') : t('huddle.mute')}
          >
            <Icon name={call.muted ? 'mic-off' : 'mic'} size={18} />
          </button>
          <button
            className={`huddle-ctl ${call.camera ? 'on' : ''}`}
            onClick={run(() => call.setCamera(!call.camera))}
            aria-pressed={Boolean(call.camera)}
            title={call.camera ? t('huddle.cameraOff') : t('huddle.cameraOn')}
          >
            <Icon name={call.camera ? 'video' : 'video-off'} size={18} />
          </button>
          {call.canShareScreen ? (
            <button
              className={`huddle-ctl ${call.screen ? 'on' : ''}`}
              onClick={run(() => call.setScreen(!call.screen))}
              aria-pressed={Boolean(call.screen)}
              title={call.screen ? t('huddle.stopShare') : t('huddle.share')}
            >
              <Icon name="screen" size={18} />
            </button>
          ) : null}
          {anyVideo ? (
            <button className="huddle-ctl" onClick={() => setStage(true)} title={t('huddle.expand')}>
              <Icon name="expand" size={18} />
            </button>
          ) : null}
          <button className="huddle-ctl leave" onClick={onLeave} title={t('huddle.leave')}>
            <Icon name="phone-off" size={18} />
            <span>{t('huddle.leaveShort')}</span>
          </button>
        </div>
      </section>
    </>
  );
}
