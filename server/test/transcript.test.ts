import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { parseVtt, recordingHref, transcriptChunks } from '../../web/src/lib/recording.js';

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'accord-transcript-test-'));
const { citationLabel } = await import('../src/search.js');

const zoom = [
  '\uFEFFWEBVTT', '',
  '1', '00:00:02.500 --> 00:00:05.000', 'Ada Lovelace: Good morning &amp; welcome.', '',
  '2', '00:00:05.000 --> 00:00:09.000', 'Ada Lovelace: Remember: osmosis is passive.', '',
  '3', '01:02:03.250 --> 01:02:06.000', 'Ben Okri: Is diffusion', 'the same?', '',
].join('\r\n');

test('a Zoom transcript keeps its times and drops speaker names unless asked', () => {
  const transcript = parseVtt(zoom);
  assert.deepEqual(transcript.speakers, ['Ada Lovelace', 'Ben Okri']);
  assert.deepEqual(transcript.cues.map((cue) => cue.start), [2.5, 5, 3723.25]);
  const [chunk] = transcriptChunks(transcript, false);
  assert.deepEqual(chunk, {
    text: 'Good morning & welcome. Remember: osmosis is passive. Is diffusion the same?',
    start: 2.5,
    end: 3726,
  });
  assert.equal(
    transcriptChunks(transcript, true)[0]?.text,
    'Ada Lovelace: Good morning & welcome. Remember: osmosis is passive. Ben Okri: Is diffusion the same?',
  );
});

test('unlabelled transcripts keep every word, and notes, styles, and settings are ignored', () => {
  const transcript = parseVtt(
    'WEBVTT - Lecture\n\nNOTE made by hand\n\nSTYLE\n::cue { color: red }\n\n' +
      '00:01.000 --> 00:02.000 align:start\nRemember: water moves.\n\n00:02.000 --> 00:03.000\n<b>It</b> is passive.\n\n' +
      '00:03.000 --> 00:04.000\n<v Cy>Thanks.</v>',
  );
  assert.deepEqual(transcript.cues.map((cue) => cue.text), ['Remember: water moves.', 'It is passive.', 'Thanks.']);
  assert.deepEqual(transcript.speakers, ['Cy']);
});

test('a long class is split into chunks that each start at their own time', () => {
  let source = 'WEBVTT\n\n';
  const stamp = (s: number) => new Date(s * 1000).toISOString().slice(11, 23);
  for (let i = 0; i < 900; i += 1) source += `${i}\n${stamp(i * 4)} --> ${stamp(i * 4 + 4)}\nT: Cells need water number ${i}.\n\n`;
  const chunks = transcriptChunks(parseVtt(source), false);
  assert.ok(chunks.length > 5 && chunks.length < 600);
  for (const chunk of chunks) {
    assert.equal(chunk.start, Number(/number (\d+)/.exec(chunk.text)![1]) * 4);
  }
});

test('files that are not transcripts are rejected with a reason', () => {
  assert.throws(() => parseVtt('1\n00:00:01,000 --> 00:00:02,000\nhi'), /not a \.vtt/);
  assert.throws(() => parseVtt('WEBVTT\n\nNOTE empty'), /No spoken text/);
});

test('recording links jump to the time only where the host supports it', () => {
  assert.equal(recordingHref('https://www.youtube.com/watch?v=a&t=5s', 75.9), 'https://www.youtube.com/watch?v=a&t=75s');
  assert.equal(recordingHref('https://youtu.be/a', 75), 'https://youtu.be/a?t=75s');
  assert.equal(recordingHref('https://vimeo.com/1', 75), 'https://vimeo.com/1#t=75s');
  assert.equal(recordingHref('https://cdn.example.com/a.mp4', 75), 'https://cdn.example.com/a.mp4#t=75');
  const zoomLink = 'https://us06web.zoom.us/rec/share/abc?pwd=secret';
  assert.equal(recordingHref(zoomLink, 75), zoomLink);
  assert.equal(recordingHref('https://youtu.be/a', undefined), 'https://youtu.be/a');
});

test('recording links, which can contain a passcode, stay out of AI prompts', () => {
  const chunk = {
    chunkId: 1, documentId: 'd', title: 'Lecture 4', tags: [], hasFile: false, text: '', score: 1,
    meta: { start: 75 }, sourceUrl: 'https://zoom.us/rec/share/abc?pwd=secret',
  };
  assert.equal(citationLabel({ ...chunk, sourceType: 'transcript' }), 'Lecture 4 · @ 1:15');
  assert.match(citationLabel({ ...chunk, sourceType: 'url' }), /https:/);
});
