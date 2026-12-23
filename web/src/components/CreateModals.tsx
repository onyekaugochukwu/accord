import { useEffect, useState } from 'react';
import type { Channel, Group, User } from '../types';
import { api, errorMessage } from '../lib/api';
import { Avatar } from './Avatar';
import { Modal } from './Modal';
import { WebSearchRules, type WebSearchRulesValue } from './WebSearchRules';
import { useI18n } from '../i18n';

export function TagPicker({
  knownTags,
  selected,
  onChange,
}: {
  knownTags: string[];
  selected: string[];
  onChange: (tags: string[]) => void;
}) {
  const { t } = useI18n();
  const [custom, setCustom] = useState('');

  function toggle(tag: string) {
    onChange(selected.includes(tag) ? selected.filter((value) => value !== tag) : [...selected, tag]);
  }

  function addCustom() {
    const clean = custom.trim().toLowerCase().replace(/\s+/g, '-');
    if (!clean) return;
    if (!selected.includes(clean)) onChange([...selected, clean]);
    setCustom('');
  }

  return (
    <div className="tag-picker">
      {knownTags.length ? (
        <div className="tag-options">
          {knownTags.map((tag) => (
            <button
              type="button"
              key={tag}
              className={`tag-chip ${selected.includes(tag) ? 'on' : ''}`}
              onClick={() => toggle(tag)}
            >
              {tag}
            </button>
          ))}
        </div>
      ) : (
        <p className="muted small">{t('create.noTags')}</p>
      )}
      <div className="tag-custom">
        <input
          value={custom}
          onChange={(event) => setCustom(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              addCustom();
            }
          }}
          placeholder={t('create.tagPlaceholder')}
        />
        <button type="button" className="btn btn-ghost btn-small" onClick={addCustom}>
          Add
        </button>
      </div>
      {selected.length ? (
        <div className="tag-selected">
          {selected.map((tag) => (
            <span className="tag-chip on" key={tag}>
              {tag}
              <button type="button" onClick={() => toggle(tag)} aria-label={`Remove ${tag}`}>
                ✕
              </button>
            </span>
          ))}
        </div>
      ) : null}
    </div>
  );
}

export function useKbTags(enabled: boolean) {
  const [tags, setTags] = useState<string[]>([]);
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    api<{ tags: string[] }>('/kb/documents')
      .then((result) => {
        if (live) setTags(result.tags);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [enabled]);
  return tags;
}

function useGroups(enabled: boolean) {
  const [groups, setGroups] = useState<Group[]>([]);
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    api<{ groups: Group[] }>('/admin/groups')
      .then((result) => {
        if (live) setGroups(result.groups);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [enabled]);
  return groups;
}

export function NewChannelModal({
  isAdmin,
  onClose,
  onCreated,
}: {
  isAdmin: boolean;
  onClose: () => void;
  onCreated: (channel: Channel) => void;
}) {
  const { t } = useI18n();
  const [name, setName] = useState('');
  const [topic, setTopic] = useState('');
  const [isQuestions, setIsQuestions] = useState(false);
  const [isAnnouncements, setIsAnnouncements] = useState(false);
  const [isPrivate, setIsPrivate] = useState(false);
  const [groupIds, setGroupIds] = useState<string[]>([]);
  const [scopes, setScopes] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const tags = useKbTags(isAdmin);
  const groups = useGroups(isAdmin);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const result = await api<{ channel: Channel }>('/channels', {
        body: { name, topic, isQuestions, isAnnouncements, isPrivate, groupIds, kbScopes: scopes },
      });
      onCreated(result.channel);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title={t('create.channel')} subtitle={t('create.channelSubtitle')} onClose={onClose}>
      <form onSubmit={submit} className="stack">
        <label className="field">
          <span>{t('create.name')}</span>
          <div className="input-prefix">
            <span>#</span>
            <input
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="launch-room"
              autoFocus
              required
              maxLength={80}
            />
          </div>
        </label>
        <label className="field">
          <span>{t('create.topicOptional')}</span>
          <input value={topic} onChange={(event) => setTopic(event.target.value)} placeholder={t('create.topicPlaceholder')} maxLength={500} />
        </label>

        {isAdmin ? (
          <div className="admin-box">
            <label className="check-row">
              <input type="checkbox" checked={isQuestions} onChange={(event) => setIsQuestions(event.target.checked)} />
              <span>
                <span><strong>{t('create.aiQuestion')}</strong></span>
                <small>{t('create.aiQuestionHelp')}</small>
              </span>
            </label>
            <label className="check-row">
              <input
                type="checkbox"
                checked={isAnnouncements}
                onChange={(event) => setIsAnnouncements(event.target.checked)}
              />
              <span>
                <strong>{t('create.announcement')}</strong>
                <small>{t('create.announcementHelp')}</small>
              </span>
            </label>
            <label className="check-row">
              <input
                type="checkbox"
                checked={isPrivate}
                onChange={(event) => setIsPrivate(event.target.checked)}
              />
              <span>
                <strong>{t('create.private')}</strong>
                <small>{t('create.privateHelp')}</small>
              </span>
            </label>
            {isPrivate ? (
              <div className="field">
                <span>{t('create.groupsAccess')}</span>
                {groups.length ? (
                  <div className="tag-options">
                    {groups.map((group) => (
                      <button
                        type="button"
                        key={group.id}
                        className={`tag-chip ${groupIds.includes(group.id) ? 'on' : ''}`}
                        onClick={() =>
                          setGroupIds((current) =>
                            current.includes(group.id)
                              ? current.filter((id) => id !== group.id)
                              : [...current, group.id],
                          )
                        }
                      >
                        {group.name}
                      </button>
                    ))}
                  </div>
                ) : (
                  <p className="muted small">{t('create.noGroups')}</p>
                )}
              </div>
            ) : null}
            {isQuestions ? (
              <div className="field">
                <span>{t('create.tagsForChannel')}</span>
                <TagPicker knownTags={tags} selected={scopes} onChange={setScopes} />
                <small className="muted">{t('create.scopeHelp')}</small>
              </div>
            ) : null}
          </div>
        ) : null}

        {error ? <div className="form-error">{error}</div> : null}
        <div className="form-actions">
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-primary" disabled={busy || !name.trim()}>
            {busy ? 'Creating…' : 'Create channel'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

export function NewDmModal({
  users,
  me,
  onClose,
  onCreated,
}: {
  users: User[];
  me: User;
  onClose: () => void;
  onCreated: (channel: Channel) => void;
}) {
  const { t } = useI18n();
  const [selected, setSelected] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  function toggle(id: string) {
    setSelected((current) =>
      current.includes(id) ? current.filter((value) => value !== id) : [...current, id],
    );
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const result = await api<{ channel: Channel }>('/dms', { body: { userIds: selected } });
      onCreated(result.channel);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title={t('create.dm')} subtitle={t('create.dmSubtitle')} onClose={onClose}>
      <form onSubmit={submit} className="stack">
        <div className="member-pick-list">
          {users
            .filter((user) => user.id !== me.id && user.role !== 'bot')
            .map((user) => (
              <label className={`member-pick ${selected.includes(user.id) ? 'on' : ''}`} key={user.id}>
                <input
                  type="checkbox"
                  checked={selected.includes(user.id)}
                  onChange={() => toggle(user.id)}
                />
                <Avatar name={user.name} avatar={user.avatar} size={30} />
                <span className="member-pick-name">{user.name} <span className="handle">@{user.username}</span></span>
                {user.role === 'admin' ? <span className="side-role">{t('create.admin')}</span> : null}
              </label>
            ))}
        </div>
        {error ? <div className="form-error">{error}</div> : null}
        <div className="form-actions">
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-primary" disabled={busy || !selected.length}>
            {busy ? t('create.starting') : selected.length > 1 ? t('create.startGroupDm') : t('create.startConversation')}
          </button>
        </div>
      </form>
    </Modal>
  );
}

export function ChannelSettingsModal({
  channel,
  onClose,
  onSaved,
}: {
  channel: Channel;
  onClose: () => void;
  onSaved: (patch: Partial<Channel>) => void;
}) {
  const { t } = useI18n();
  const [topic, setTopic] = useState(channel.topic);
  const [isQuestions, setIsQuestions] = useState(channel.isQuestions);
  const [isAnnouncements, setIsAnnouncements] = useState(channel.isAnnouncements);
  const [aiAutoPublish, setAiAutoPublish] = useState(Boolean(channel.aiAutoPublish));
  const [isPrivate, setIsPrivate] = useState(channel.isPrivate);
  const [groupIds, setGroupIds] = useState<string[]>(channel.groupIds);
  const [scopes, setScopes] = useState<string[]>(channel.kbScopes);
  const [web, setWeb] = useState<WebSearchRulesValue>({ mode: channel.webSearch ?? 'default', domains: channel.webDomains ?? [], dailyLimit: channel.webDailyLimit ?? 0 });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const tags = useKbTags(true);
  const groups = useGroups(true);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const result = await api<{ channel: Partial<Channel> }>(`/channels/${channel.id}`, {
        method: 'PATCH',
        body: {
          topic,
          isQuestions,
          isAnnouncements,
          isPrivate,
          groupIds,
          kbScopes: scopes,
          aiAutoPublish: isQuestions && aiAutoPublish,
          ...(isQuestions ? { webSearch: web.mode, webDomains: web.domains, webDailyLimit: web.dailyLimit } : {}),
        },
      });
      onSaved(result.channel);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title={t('create.channelSettings', { channel: channel.name })} onClose={onClose}>
      <form onSubmit={submit} className="stack">
        <label className="field">
          <span>{t('create.topic')}</span>
          <input value={topic} onChange={(event) => setTopic(event.target.value)} maxLength={500} />
        </label>
        <div className="admin-box">
          <label className="check-row">
            <input type="checkbox" checked={isQuestions} onChange={(event) => setIsQuestions(event.target.checked)} />
            <span>
              <strong>{t('create.aiQuestion')}</strong>
              <small>{t('create.topicAiHelp')}</small>
            </span>
          </label>
          {isQuestions ? (
            <label className="check-row sub">
              <input type="checkbox" checked={aiAutoPublish} onChange={(event) => setAiAutoPublish(event.target.checked)} />
              <span>
                <strong>{t('create.autoPublish')}</strong>
                <small>{t('create.autoPublishHelp')}</small>
              </span>
            </label>
          ) : null}
          <label className="check-row">
            <input
              type="checkbox"
              checked={isAnnouncements}
              onChange={(event) => setIsAnnouncements(event.target.checked)}
            />
            <span>
              <strong>{t('create.announcement')}</strong>
              <small>{t('create.announcementHelp')}</small>
            </span>
          </label>
          <label className="check-row">
            <input
              type="checkbox"
              checked={isPrivate}
              onChange={(event) => setIsPrivate(event.target.checked)}
            />
            <span>
              <strong>{t('create.private')}</strong>
              <small>{t('create.privateHelp')}</small>
            </span>
          </label>
          {isPrivate ? (
            <div className="field">
              <span>{t('create.groupsAccess')}</span>
              {groups.length ? (
                <div className="tag-options">
                  {groups.map((group) => (
                    <button
                      type="button"
                      key={group.id}
                      className={`tag-chip ${groupIds.includes(group.id) ? 'on' : ''}`}
                      onClick={() =>
                        setGroupIds((current) =>
                          current.includes(group.id)
                            ? current.filter((id) => id !== group.id)
                            : [...current, group.id],
                        )
                      }
                    >
                      {group.name}
                    </button>
                  ))}
                </div>
              ) : (
                <p className="muted small">{t('create.noGroups')}</p>
              )}
            </div>
          ) : null}
          {isQuestions ? (
            <div className="field">
              <span>{t('create.tags')}</span>
              <TagPicker knownTags={tags} selected={scopes} onChange={setScopes} />
            </div>
          ) : null}
          {isQuestions ? <WebSearchRules kind="channel" value={web} onChange={setWeb} /> : null}
        </div>
        {error ? <div className="form-error">{error}</div> : null}
        <div className="form-actions">
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-primary" disabled={busy}>
            {busy ? 'Saving…' : 'Save changes'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

