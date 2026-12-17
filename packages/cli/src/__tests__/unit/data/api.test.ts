import assert from 'node:assert/strict';
import { test } from 'vitest';
import type { AuthConfig } from '@ulabase/kit';
import { call, explain, isApiError } from '../../../data/api.js';
import { detailsOf } from '../../../data/ui/Screen.js';

/** A service that gives these answers, one each time, and the last one from then on. */
function serviceWith(...answers: (() => Response)[]) {
  const seen = { requests: 0 };
  const config: AuthConfig = {
    apiBaseUrl: 'https://c0ffee.ulabase.app',
    getToken: () => 'ulak_test',
    onError: () => {},
    transport: async () => answers[Math.min(seen.requests++, answers.length - 1)]!(),
  };
  return { config, seen };
}

const says = (status: number, body: object) => () => Response.json(body, { status });
const fails = (code: string) => () => {
  throw new TypeError('fetch failed', { cause: Object.assign(new Error(code), { code }) });
};

async function failure(answer: () => Response, method = 'PUT'): Promise<string> {
  try {
    await call(serviceWith(answer).config, '/books/a', { method });
  } catch (err) {
    if (isApiError(err)) return explain(err);
    throw err;
  }
  throw new Error('it did not fail');
}

test('what is wrong for a schema is said one for each line', async () => {
  const message = 'Request content violates schema book: #: required key [title] not found, #/price: expected type: Number, found: String, #/author/name: expected minLength: 1, actual: 0';
  assert.deepEqual((await failure(says(400, { message }))).split('\n'), [
    'The document does not match the schema book:',
    '• required key [title] not found',
    '• price: expected type: Number, found: String',
    '• author.name: expected minLength: 1, actual: 0',
  ]);
  assert.equal(await failure(says(400, { message: 'Invalid id' })), 'The service refused it: Invalid id');
});

test('a constraint says its message, its name and the documents that break it', async () => {
  const body = { message: 'two orders cannot hold the same seat', constraint: 'oneSeat', violations: [{ _id: { $oid: '6941a7c25f1e4b0c9d3a7e99' } }, { _id: 'b' }, 3] };
  const text = await failure(says(409, body));
  assert.equal(text, 'two orders cannot hold the same seat\nThe constraint oneSeat refused it. Documents that break it: 6941a7c25f1e4b0c9d3a7e99, "b"');
});

test('a duplicate key is said in plain words, though it is a 417', async () => {
  const message = 'Duplicate key error (insert with existing _id, update a document not matching specified filter or unique index violation)';
  assert.match(await failure(says(417, { message })), /^There is already a document with the same _id/);
  const onId = 'Duplicate key: index _id_, key { _id: "a" }: a document with this key already exists';
  assert.equal(await failure(says(417, { message: onId })), 'There is already a document with this _id: { _id: "a" }');
  const onEmail = 'Duplicate key: index email_1, key { email: "a@b.c" }: a document with this key already exists';
  assert.match(await failure(says(417, { message: onEmail })), /must be unique: \{ email: "a@b.c" \}\nThe index is email_1\.$/);
});

test('a write that met another one is sent again, and a constraint is not', async () => {
  const conflict = says(409, { message: 'Write conflict', retryable: true });
  const once = serviceWith(conflict, () => new Response(null, { status: 200 }));
  await call(once.config, '/books/a', { method: 'PATCH' });
  assert.equal(once.seen.requests, 2);

  const always = serviceWith(conflict);
  await assert.rejects(call(always.config, '/books/a', { method: 'PATCH' }));
  assert.equal(always.seen.requests, 4);

  const rule = serviceWith(says(409, { message: 'no', constraint: 'oneSeat' }));
  await assert.rejects(call(rule.config, '/books/a', { method: 'PATCH' }));
  assert.equal(rule.seen.requests, 1);
});

test('without an answer it says whether the write may have been made', async () => {
  assert.equal(await failure(fails('ENOTFOUND')), 'The service cannot be reached: ENOTFOUND. Nothing was changed.');
  assert.match(await failure(fails('ECONNRESET')), /connection was lost: ECONNRESET.*may have been made/);
  assert.match(await failure(fails('ECONNRESET'), 'GET'), /Nothing was changed/);
});

test('a failure that fits stays on the message line, a longer one gets its lines', () => {
  assert.deepEqual(detailsOf('short', 40, 5), []);
  assert.deepEqual(detailsOf('one\n• two three four five six seven eight', 30, 5), ['one', '• two three four five six', '  seven eight']);
  assert.deepEqual(detailsOf('a\nb\nc\nd', 40, 3), ['a', 'b', '… 2 more lines']);
});
