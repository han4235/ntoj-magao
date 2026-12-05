import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import {
  buildRecordDetailUrl,
  fetchLatestObjectiveAnswers,
  parseObjectiveAnswers,
  pickLatestObjectiveRecordId,
} from './objective';

test('parseObjectiveAnswers parses single, multi, and text YAML answers', () => {
  const code = [
    "'1': C",
    "'2': D",
    "'3':",
    '  - A',
    '  - C',
    "'4': 42",
    "'5': ''",
  ].join('\n');
  assert.deepEqual(parseObjectiveAnswers(code), {
    1: 'C',
    2: 'D',
    3: ['A', 'C'],
    4: '42',
  });
});

test('parseObjectiveAnswers rejects empty, invalid, or non-object YAML', () => {
  assert.equal(parseObjectiveAnswers(''), null);
  assert.equal(parseObjectiveAnswers('   '), null);
  assert.equal(parseObjectiveAnswers(null), null);
  assert.equal(parseObjectiveAnswers('- A\n- B\n'), null);
  assert.equal(parseObjectiveAnswers('plain string'), null);
  assert.equal(parseObjectiveAnswers('1: [unterminated'), null);
});

test('pickLatestObjectiveRecordId skips artwork and pretest records', () => {
  assert.equal(pickLatestObjectiveRecordId([
    { _id: '6b12d4deaa54a4132e06ea99', kind: 'turtleArtwork' },
    { _id: '6b12d4deaa54a4132e06ea88', contest: '000000000000000000000001' },
    { _id: '6b12d4deaa54a4132e06ea4b', contest: null },
    { _id: '6b12d4deaa54a4132e06ea00', contest: null },
  ]), '6b12d4deaa54a4132e06ea4b');
  assert.equal(pickLatestObjectiveRecordId([]), '');
});

test('buildRecordDetailUrl replaces raw and encoded rid placeholders without mutating query params', () => {
  assert.equal(
    buildRecordDetailUrl('/record/%7Brid%7D?tid=abc&x=a%26b', '6b12d4deaa54a4132e06ea4b'),
    '/record/6b12d4deaa54a4132e06ea4b?tid=abc&x=a%26b',
  );
  assert.equal(
    buildRecordDetailUrl('/record/{rid}', '6b12d4deaa54a4132e06ea4b'),
    '/record/6b12d4deaa54a4132e06ea4b',
  );
});

test('fetchLatestObjectiveAnswers restores latest own submission in practice and homework modes', async () => {
  const calls: Array<{ url: string, qs?: Record<string, any> }> = [];
  const answers = await fetchLatestObjectiveAnswers({
    uid: 50,
    problemDocId: 806,
    canViewRecord: true,
    getSubmissionsUrl: '/record?fullStatus=true&pid=806',
    getRecordDetailUrl: '/record/%7Brid%7D',
    getJson: async (url, qs) => {
      calls.push({ url, qs });
      if (url.startsWith('/record?')) {
        return { rdocs: [{ _id: '6b12d4deaa54a4132e06ea4b', contest: null }] };
      }
      return { rdoc: { code: "'1': C\n'2': D\n" } };
    },
  });
  assert.deepEqual(answers, { 1: 'C', 2: 'D' });
  assert.deepEqual(calls, [
    { url: '/record?fullStatus=true&pid=806', qs: { uidOrName: '50' } },
    { url: '/record/6b12d4deaa54a4132e06ea4b', qs: undefined },
  ]);
});

test('fetchLatestObjectiveAnswers uses contest tsdoc rid directly without hitting record list', async () => {
  const calls: string[] = [];
  const answers = await fetchLatestObjectiveAnswers({
    uid: 50,
    problemDocId: 806,
    tdoc: { _id: '65f000000000000000000001', rule: 'oi' },
    tsdoc: { detail: { 806: { rid: '6b12d4deaa54a4132e06ea4b' } } },
    canViewRecord: true,
    getSubmissionsUrl: '/record?fullStatus=true&pid=806&tid=65f000000000000000000001',
    getRecordDetailUrl: '/record/%7Brid%7D?tid=65f000000000000000000001',
    getJson: async (url) => {
      calls.push(url);
      return { rdoc: { code: "'1': A\n" } };
    },
  });
  assert.deepEqual(answers, { 1: 'A' });
  assert.deepEqual(calls, ['/record/6b12d4deaa54a4132e06ea4b?tid=65f000000000000000000001']);
});

test('fetchLatestObjectiveAnswers skips remote requests for guests or hidden contest records', async () => {
  let called = false;
  const getJson = async () => {
    called = true;
    return {};
  };
  assert.equal(await fetchLatestObjectiveAnswers({
    uid: 0,
    problemDocId: 806,
    getSubmissionsUrl: '/record?fullStatus=true&pid=806',
    getRecordDetailUrl: '/record/%7Brid%7D',
    getJson,
  }), null);
  assert.equal(await fetchLatestObjectiveAnswers({
    uid: 50,
    problemDocId: 806,
    canViewRecord: false,
    getSubmissionsUrl: '/record?fullStatus=true&pid=806',
    getRecordDetailUrl: '/record/%7Brid%7D',
    getJson,
  }), null);
  assert.equal(called, false);
});
