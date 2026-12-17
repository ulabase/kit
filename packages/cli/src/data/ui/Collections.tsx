/**
 * The explorer: the collections of the service, the documents of one, and one document. Copy these
 * screens for your own data: lists whose keys act on a row, a form, and a page to read.
 */
import { useEffect, useRef, useState } from 'react';
import { Box, Text, useInput } from 'ink';
import type { AuthConfig } from '@ulabase/kit';
import {
  EVERYTHING,
  MAX_PAGE,
  countDocuments,
  createCollection,
  idOf,
  listCollections,
  listDocuments,
  parseQuery,
} from '../collections.js';
import type { Document, Query } from '../collections.js';
import {
  createDocument,
  deleteDocument,
  parseDocument,
  parseUpdate,
  patchDocument,
  readDocument,
  replaceDocument,
} from '../documents.js';
import { BLANK, textOfDocument, textOfNew, textToReplace } from '../editor.js';
import { checkPredicate } from '../services.js';
import { isBucket, isSpecial, rulesOf } from '../special.js';
import { tableOf } from '../table.js';
import { fieldsOf } from './assist.js';
import { Editor } from './Editor.js';
import { Form } from './Form.js';
import { documentLines } from './document.js';
import { CURSOR_WIDTH, List } from './List.js';
import { Empty, Lines, Panel, Screen, useArea } from './Screen.js';
import type { Action, Message, Question } from './Screen.js';
import { messageOf, useTask } from './task.js';
import { textFields } from './text.js';
import type { TextField } from './text.js';
import { WIDE, theme } from './theme.js';

interface Common {
  config: AuthConfig;
  /** The name of the service. */
  service: string;
  onBack: () => void;
}

export function Collections({ config, service, onBack }: Common) {
  const { busy, message, setMessage, run } = useTask();
  const { width, height } = useArea();
  // null until the service has answered: no answer is not an empty service
  const [found, setFound] = useState<string[] | null>(null);
  const names = found ?? [];
  const [cursor, setCursor] = useState(0);
  const [creating, setCreating] = useState(false);
  const [open, setOpen] = useState<string | null>(null);

  const load = async () => {
    const now = await listCollections(config);
    setFound(now);
    return now;
  };
  const refresh = () => run(async () => void (await load()));
  useEffect(() => void refresh(), []);

  if (open !== null) return <Documents config={config} service={service} collection={open} onBack={() => setOpen(null)} />;

  if (creating) {
    return (
      <CreateCollection
        config={config}
        service={service}
        onBack={() => setCreating(false)}
        onCreated={name => {
          setCreating(false);
          void run(async () => {
            setCursor(Math.max(0, (await load()).indexOf(name)));
            return { text: `Collection ${name} created` };
          });
        }}
      />
    );
  }

  const current = names[Math.min(cursor, names.length - 1)];
  const wide = Math.min(Math.max(16, ...names.map(name => name.length)), Math.max(16, width - 50)) + 1;
  const actions: Action[] = [
    {
      key: 'Enter',
      label: 'open',
      run: () => {
        setMessage(null);
        if (current !== undefined) setOpen(current);
      },
    },
    {
      key: 'c',
      label: 'create',
      run: () => {
        setMessage(null);
        setCreating(true);
      },
    },
    { key: 'r', label: 'refresh', run: () => void refresh(), minor: true },
  ];
  return (
    <Screen path={[service]} actions={actions} onBack={onBack} message={message} busy={busy}>
      <Panel title="Collections" info={names.length > 0 ? String(names.length) : ''} width={width} height={height}>
        {found?.length === 0 ? (
          <Empty>No collections yet. Press c to create one.</Empty>
        ) : (
          <List
            rows={names}
            rowId={name => name}
            columns={[
              { width: wide, value: name => name },
              { width: Math.max(1, width - 8 - CURSOR_WIDTH - wide), value: name => (isSpecial(name) ? rulesOf(name).about : '') },
            ]}
            height={height - 2}
            cursor={cursor}
            onCursor={setCursor}
            active={!busy}
          />
        )}
      </Panel>
    </Screen>
  );
}

/** Enter on a screen with fields: shown here, run by the form. */
const send = (label: string): Action => ({ key: 'Enter', label, run: () => {} });

function CreateCollection({ config, service, onBack, onCreated }: Common & {
  onCreated: (name: string) => void;
}) {
  const { busy, message, run } = useTask();
  const { width, height } = useArea();
  return (
    <Screen path={[service, 'new collection']} typing actions={[send('create')]} onBack={onBack} message={message} busy={busy}>
      <Panel title="New collection" width={width} height={height}>
        <Form
          fields={[{ name: 'name', label: 'Name', example: 'orders' }]}
          width={width - 4}
          height={height - 2}
          busy={busy}
          onSubmit={({ name }) =>
            void run(async () => {
              await createCollection(config, name.trim());
              onCreated(name.trim());
            })
          }
        />
      </Panel>
    </Screen>
  );
}

function Documents({ config, service, collection, onBack }: Common & { collection: string }) {
  const { busy, message, setMessage, run } = useTask();
  const { width, height } = useArea();
  // what fits in the window: the query takes a line, the border of the panel two and the header of the table one
  const pageSize = Math.max(1, Math.min(MAX_PAGE, height - 4));
  const [docs, setDocs] = useState<Document[]>([]);
  const [count, setCount] = useState<number | null>(null);
  const [page, setPage] = useState(1);
  const [cursor, setCursor] = useState(0);
  const [field, setField] = useState(0);
  const [query, setQuery] = useState(EVERYTHING);
  const [querying, setQuerying] = useState(false);
  const [choosingPage, setChoosingPage] = useState(false);
  // the filter the count is for: turning a page does not count again
  const counted = useRef<string | null>(null);
  // the size of the page on the screen: 0 before the first
  const shownSize = useRef(0);
  const [open, setOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [writing, setWriting] = useState<Writing | null>(null);
  // the JSON as it is, in place of the texts made to be read
  const [raw, setRaw] = useState(false);
  // the names of the fields seen so far, to suggest them: a page may have some only, and so may the keys
  const [fields, setFields] = useState<string[]>([]);

  const [userFields, setUserFields] = useState<string[]>([]);
  useEffect(() => {
    if (collection !== 'acl') return;
    // only to suggest them: without them the rest works the same
    listDocuments(config, 'users', 1, 50, EVERYTHING).then(
      users => setUserFields(fieldsOf(users).filter(field => !/token/i.test(field))),
      () => {}
    );
  }, []);

  /** Reads a page. `again` counts the documents too, though the filter is the same. */
  const read = async (wanted: number, asked = query, again = false): Promise<Document[]> => {
    const size = again || counted.current !== asked.filter ? countDocuments(config, collection, asked) : null;
    const [found, total] = await Promise.all([listDocuments(config, collection, wanted, pageSize, asked), size]);
    // an empty page after the first: somebody deleted documents since the last count
    const now = total ?? (found.length === 0 && wanted > 1 ? await countDocuments(config, collection, asked) : null);
    setDocs(found);
    setFields(known => [...new Set([...known, ...fieldsOf(found)])]);
    if (now !== null) {
      setCount(now);
      counted.current = asked.filter;
    }
    setPage(wanted);
    // kept only once the service accepted it
    setQuery(asked);
    return found;
  };
  const load = (wanted: number, asked = query, at: 'first' | 'last' | 'same' = 'first', again = false) =>
    run(async () => {
      const found = await read(wanted, asked, again);
      if (at !== 'same') setCursor(at === 'first' ? 0 : Math.max(0, found.length - 1));
    });

  // also when the window changes, once what is running ends: the cursor stays on its document
  useEffect(() => {
    if (busy || shownSize.current === pageSize) return;
    const at = (page - 1) * shownSize.current + cursor;
    shownSize.current = pageSize;
    void run(async () => {
      await read(Math.floor(at / pageSize) + 1);
      setCursor(at % pageSize);
    });
  }, [pageSize, busy]);

  /** Opens the editor on a document as it is now: the one in the list may be old, or have some fields only. */
  const write = (kind: 'update' | 'patch', doc: Document) =>
    run(async () => setWriting({ kind, before: await readDocument(config, collection, doc._id) }));

  /** Opens the editor on a text of a document, or asks which one when there are more. */
  const writeText = (doc: Document) =>
    run(async () => {
      const before = await readDocument(config, collection, doc._id);
      const texts = textFields(JSON.parse(textOfDocument(before)) as object);
      const [only] = texts;
      if (!only) return { text: 'This document has no text to write', note: true };
      setWriting(texts.length === 1 ? { kind: 'text', before, field: only } : { kind: 'which', before, texts });
      return null;
    });

  /** Sends what was written. A failure goes back to the editor, which shows it and keeps the text. */
  async function send(what: Sendable, text: string, over = false): Promise<void> {
    let done: Message = { text: 'Nothing was changed', note: true };
    if (what.kind === 'create') {
      const id = await createDocument(config, collection, parseDocument(text));
      done = { text: `Document ${id} created` };
      void reload(1, id, done);
    } else {
      // over what somebody else wrote in the meantime, when the user says so
      const before = over ? await readDocument(config, collection, what.before._id) : what.before;
      const patch = async (update: unknown) => {
        await patchDocument(config, collection, before, update);
        return true;
      };
      const changed =
        what.kind === 'text'
          ? text !== what.field.text && (await patch({ $set: { [what.field.path]: text } }))
          : what.kind === 'update'
            ? await replaceDocument(config, collection, before, parseDocument(text))
            : await patch(parseUpdate(text));
      if (changed) done = { text: `Document ${idOf(before)} changed` };
      void reload(page, idOf(before), done);
    }
    setWriting(null);
  }

  /** Reads a page again after a write, with the cursor on the document that was written. */
  const reload = (wanted: number, id: string, done: Message) =>
    run(async () => {
      let at: number;
      try {
        at = (await read(wanted, query, true)).findIndex(d => idOf(d) === id);
      } catch (err) {
        // the write was made: only the list is old
        return { error: true, text: `${done.text}, but the list could not be read again. ${messageOf(err).text}` };
      }
      // with a filter or a sort it may be elsewhere
      if (at < 0) setOpen(false);
      setCursor(Math.max(0, at));
      return done;
    });

  const remove = (doc: Document) =>
    run(async () => {
      await deleteDocument(config, collection, doc);
      setOpen(false);
      // it may have been the last one of its page
      if ((await read(page, query, true)).length === 0 && page > 1) await read(page - 1);
      return { text: `Document ${idOf(doc)} deleted` };
    });

  const current = docs[Math.min(cursor, docs.length - 1)];
  const onCurrent = (key: string, label: string, act: (doc: Document) => void): Action => ({
    key,
    label,
    run: () => {
      setMessage(null);
      if (current) act(current);
    },
  });
  const { no = {} } = rulesOf(collection);
  const writes = [
    ...(no.update ? [] : [onCurrent('u', 'update', doc => void write('update', doc))]),
    ...(no.patch
      ? []
      : [
          onCurrent('m', 'patch', doc => void write('patch', doc)),
          // a text is sent with a patch
          { ...onCurrent('t', 'text', doc => void writeText(doc)), minor: true },
        ]),
    onCurrent('d', 'delete', () => setDeleting(true)),
  ];
  const view: Action = { key: 'v', label: raw ? 'read' : 'raw', run: () => setRaw(!raw), minor: true };
  const question: Question | null =
    deleting && current
      ? {
          title: 'Delete this document?',
          text: `${idOf(current)}, in ${collection}`,
          yesLabel: 'delete',
          yes: () => {
            setDeleting(false);
            void remove(current);
          },
          no: () => setDeleting(false),
        }
      : null;

  if (writing?.kind === 'which') {
    const { before, texts } = writing;
    return (
      <ChooseText
        path={[service, collection, idOf(before)]}
        texts={texts}
        onChoose={field => setWriting({ kind: 'text', before, field })}
        onBack={() => setWriting(null)}
      />
    );
  }

  if (writing) {
    return (
      <WriteDocument
        config={config}
        service={service}
        collection={collection}
        writing={writing}
        fields={fields}
        userFields={userFields}
        onSend={(text, over) => send(writing, text, over)}
        onBack={() => setWriting(null)}
      />
    );
  }

  if (querying) {
    return (
      <QueryDocuments
        service={service}
        collection={collection}
        query={query}
        fields={fields}
        onBack={() => setQuerying(false)}
        onQuery={asked => {
          setQuerying(false);
          void load(1, asked);
        }}
      />
    );
  }

  const pages = Math.max(1, Math.ceil((count ?? 0) / pageSize));

  if (choosingPage) {
    return (
      <ChoosePage
        path={[service, collection]}
        page={page}
        pages={pages}
        onBack={() => setChoosingPage(false)}
        onChoose={wanted => {
          setChoosingPage(false);
          void load(wanted);
        }}
      />
    );
  }

  if (open && current) {
    return (
      <DisplayDocument
        service={service}
        collection={collection}
        document={current}
        actions={[...writes, view]}
        raw={raw}
        question={question}
        message={message}
        busy={busy}
        onBack={() => {
          setMessage(null);
          setOpen(false);
        }}
      />
    );
  }

  // in a wide window the selected document is beside the table
  const beside = width >= WIDE ? Math.floor(width * 0.4) : 0;
  const tableWidth = width - beside;
  const table = tableOf(docs, tableWidth - 4 - CURSOR_WIDTH, field, true);
  const cells = new Map(docs.map((doc, i) => [doc, table.rows[i]!]));
  const before = (page - 1) * pageSize;
  const turn = (by: 1 | -1) => () => {
    if (page + by >= 1 && page + by <= pages) void load(page + by);
    else setMessage({ text: by === 1 ? 'This is the last page' : 'This is the first page', note: true });
  };
  const info = [
    ...(table.from === 0 && table.to === table.fields ? [] : [`← fields ${table.from + 1}-${table.to} of ${table.fields} →`]),
    ...(count && docs.length > 0 ? [`${before + 1}-${before + docs.length} of ${count.toLocaleString('en')}`] : []),
    ...(pages > 1 ? [`page ${page} of ${pages.toLocaleString('en')}`] : []),
  ];

  return (
    <Screen
      path={[service, collection]}
      actions={[
        onCurrent('Enter', 'open', () => setOpen(true)),
        ...(no.create ? [] : [{ key: 'c', label: 'create', run: () => setWriting({ kind: 'create' }) }]),
        ...writes,
        { key: 'f', label: 'query', run: () => setQuerying(true) },
        ...(pages > 1
          ? [
              { key: 'n', label: 'next', run: turn(1) },
              { key: 'p', label: 'prev', run: turn(-1) },
              { key: 'g', label: 'page', run: () => setChoosingPage(true), minor: true },
            ]
          : []),
        { key: 'r', label: 'refresh', run: () => void load(page, query, 'same', true), minor: true },
        ...(beside > 0 ? [view] : []),
      ]}
      onBack={onBack}
      question={question}
      message={message}
      busy={busy}
    >
      <Box flexDirection="column" width={width}>
        <QueryLine query={query} />
        <Box>
          <Panel title={collection} info={info.join(' · ')} width={tableWidth} height={height - 1}>
            {docs.length === 0 && count !== null ? (
              <Empty>{query.filter ? 'No document matches the filter. Press f to change it.' : isBucket(collection) ? 'No files yet.' : no.create ? 'No documents.' : 'No documents yet. Press c to create one.'}</Empty>
            ) : (
              <List
                rows={docs}
                rowId={idOf}
                columns={table.columns.map((c, i) => ({ ...c, value: (doc: Document) => cells.get(doc)?.[i] ?? '' }))}
                height={height - 3}
                cursor={cursor}
                onCursor={setCursor}
                active={!busy && !question}
                pages={{
                  before: page > 1,
                  after: page < pages,
                  onPage: by => void load(page + by, query, by === 1 ? 'first' : 'last'),
                }}
                onSide={by => {
                  if (by === 1 && table.to < table.fields) setField(table.from + 1);
                  if (by === -1) setField(Math.max(0, table.from - 1));
                }}
              />
            )}
          </Panel>
          {beside > 0 && (
            <Panel title={current ? idOf(current) : 'Document'} width={beside} height={height - 1}>
              {current && (
                <Lines lines={documentLines(current, { width: beside - 4, raw, most: 12 })} height={height - 3} />
              )}
            </Panel>
          )}
        </Box>
      </Box>
    </Screen>
  );
}

/** What the editor is open on. */
type Sendable =
  | { kind: 'create' }
  | { kind: 'update' | 'patch'; before: Document }
  | { kind: 'text'; before: Document; field: TextField };
/** With `which`, one of the texts is to be chosen first. */
type Writing = Sendable | { kind: 'which'; before: Document; texts: TextField[] };

function WriteDocument({ config, service, collection, writing, fields, userFields, onSend, onBack }: Common & {
  collection: string;
  writing: Sendable;
  /** The names of the fields of the collection. */
  fields: string[];
  /** For a permission, the fields of the users. */
  userFields: string[];
  onSend: (text: string, over?: boolean) => Promise<void>;
}) {
  const own = writing.kind === 'create' ? [] : fieldsOf([writing.before]);
  const subject = {
    kind: writing.kind === 'patch' ? ('update' as const) : ('document' as const),
    fields: [...new Set([...own, ...fields])],
    permission: collection === 'acl',
    userFields,
  };
  const common = { subject, onSend, onBack, check: (predicate: string) => checkPredicate(config, predicate) };
  const { hint, patchHint } = rulesOf(collection);
  if (writing.kind === 'create') {
    return (
      <Editor
        {...common}
        path={[service, collection, 'new document']}
        title="New document"
        hint={hint ?? 'Without an _id the service gives it one.'}
        initial={textOfNew(collection)}
        row={1}
      />
    );
  }
  const id = idOf(writing.before);
  if (writing.kind === 'text') {
    const { path, text, format } = writing.field;
    return (
      <Editor
        onSend={onSend}
        onBack={onBack}
        path={[service, collection, id, path]}
        title={path}
        hint="The text of this field only. The rest of the document stays as it is."
        initial={text}
        format={format}
      />
    );
  }
  if (writing.kind === 'update') {
    return (
      <Editor
        {...common}
        path={[service, collection, id, 'update']}
        title="Update"
        hint={hint ?? 'The whole document: a field you take out is gone.'}
        initial={textToReplace(collection, writing.before)}
      />
    );
  }
  return (
    <Editor
      {...common}
      path={[service, collection, id, 'patch']}
      title="Patch"
      hint={patchHint ?? 'Only what changes: {"price": 12, "$inc": {"stock": -1}, "$unset": {"old": ""}}'}
      initial={BLANK}
      row={1}
      beside={{ title: id, document: JSON.parse(textOfDocument(writing.before)) }}
    />
  );
}

/** The texts of a document, to choose the one to write. */
function ChooseText({ path, texts, onChoose, onBack }: {
  path: string[];
  texts: TextField[];
  onChoose: (field: TextField) => void;
  onBack: () => void;
}) {
  const { width, height } = useArea();
  const [cursor, setCursor] = useState(0);
  const names = Math.min(30, Math.max(5, ...texts.map(t => t.path.length)));
  return (
    <Screen
      path={[...path, 'text']}
      actions={[{ key: 'Enter', label: 'write', run: () => onChoose(texts[cursor]!) }]}
      onBack={onBack}
    >
      <Panel title="Which text?" info={String(texts.length)} width={width} height={height}>
        <List
          rows={texts}
          rowId={t => t.path}
          columns={[
            { title: 'field', width: names, value: t => t.path },
            { title: 'format', width: 8, value: t => t.format },
            { title: 'text', width: Math.max(10, width - names - 18), value: t => t.text },
          ]}
          height={height - 2}
          cursor={cursor}
          onCursor={setCursor}
          active
        />
      </Panel>
    </Screen>
  );
}

function ChoosePage({ path, page, pages, onChoose, onBack }: {
  path: string[];
  page: number;
  pages: number;
  onChoose: (page: number) => void;
  onBack: () => void;
}) {
  const { message, setMessage } = useTask();
  const { width, height } = useArea();
  return (
    <Screen path={[...path, 'page']} typing actions={[send('go')]} onBack={onBack} message={message}>
      <Panel title="Go to page" info={`now ${page} of ${pages.toLocaleString('en')}`} width={width} height={height}>
        <Form
          fields={[{ name: 'page', label: `Page, from 1 to ${pages}`, example: String(pages) }]}
          width={width - 4}
          height={height - 2}
          busy={false}
          onSubmit={({ page: typed }) => {
            const wanted = Number(typed);
            if (typed.trim() !== '' && Number.isInteger(wanted) && wanted >= 1 && wanted <= pages) onChoose(wanted);
            else setMessage({ error: true, text: `Type a number from 1 to ${pages}` });
          }}
        />
      </Panel>
    </Screen>
  );
}

/** The query in use, above the documents. */
function QueryLine({ query }: { query: Query }) {
  const parts = [
    ['filter', query.filter],
    ['sort', query.sort],
    ['keys', query.keys],
  ].filter(([, text]) => text);
  if (parts.length === 0) return <Text dimColor wrap="truncate">{' All the documents, the newest first'}</Text>;
  return (
    <Text wrap="truncate">
      {parts.map(([name, text]) => (
        <Text key={name}>
          <Text color={theme.accent} bold>{` ${name} `}</Text>
          {`${text}  `}
        </Text>
      ))}
    </Text>
  );
}

function QueryDocuments({ service, collection, query, fields, onBack, onQuery }: Omit<Common, 'config'> & {
  collection: string;
  query: Query;
  /** The names of the fields of the collection. */
  fields: string[];
  onQuery: (query: Query) => void;
}) {
  const { message, setMessage } = useTask();
  const { width, height } = useArea();
  const [close, setClose] = useState<(() => void) | null>(null);
  return (
    <Screen path={[service, collection, 'query']} typing actions={[send('apply')]} onBack={onBack} onDismiss={close ?? undefined} message={message}>
      <Panel title="Query" width={width} height={height}>
        {/* above the form: what comes after it would cover the suggestions */}
        <Text dimColor wrap="truncate">{' Tab takes a suggestion, or goes to the next field. Ctrl+U clears one.'}</Text>
        <Form
          fields={[
            {
              name: 'filter',
              label: 'Filter',
              hint: 'which documents',
              example: '{"city": "Rome", "total": {"$gt": 100}}',
              initial: query.filter,
              json: { kind: 'filter', fields },
            },
            {
              name: 'sort',
              label: 'Sort',
              hint: '1 from the lowest, -1 from the highest',
              example: '{"total": -1}',
              initial: query.sort,
              json: { kind: 'sort', fields },
            },
            {
              name: 'keys',
              label: 'Keys',
              hint: '1 only these fields, 0 all but these',
              example: '{"title": 1, "total": 1}',
              initial: query.keys,
              json: { kind: 'keys', fields },
            },
          ]}
          width={width - 4}
          height={height - 3}
          busy={false}
          onSuggesting={by => setClose(() => by)}
          onSubmit={values => {
            try {
              onQuery(parseQuery(values));
            } catch (err) {
              setMessage(messageOf(err));
            }
          }}
        />
      </Panel>
    </Screen>
  );
}

function DisplayDocument({ service, collection, document, raw, actions, question, message, busy, onBack }: Omit<Common, 'config'> & {
  collection: string;
  document: Document;
  raw: boolean;
  actions: Action[];
  question: Question | null;
  message: Message | null;
  busy: boolean;
}) {
  const { width, height } = useArea();
  const [wanted, setWanted] = useState(0);

  const lines = documentLines(document, { width: width - 4, raw });
  const shown = Math.max(1, height - 2);
  const last = Math.max(0, lines.length - shown);
  const top = Math.min(wanted, last);

  useInput(
    (_, key) => {
      const to = (line: number) => setWanted(Math.max(0, Math.min(line, last)));
      if (key.upArrow) to(top - 1);
      else if (key.downArrow) to(top + 1);
      else if (key.pageUp) to(top - shown);
      else if (key.pageDown) to(top + shown);
      else if (key.home) to(0);
      else if (key.end) to(last);
    },
    { isActive: !busy && !question }
  );

  const id = idOf(document);
  const info = last > 0 ? `lines ${top + 1}-${Math.min(top + shown, lines.length)} of ${lines.length}` : '';
  return (
    <Screen path={[service, collection, id]} actions={actions} onBack={onBack} question={question} message={message} busy={busy}>
      <Panel title={id} info={info} width={width} height={height}>
        <Lines lines={lines} height={shown} top={top} />
      </Panel>
    </Screen>
  );
}
