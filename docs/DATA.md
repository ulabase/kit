# The data of a service: `ulabase data`

Browse and edit the collections and documents of your services, in the terminal.

```bash
ulabase login --new-token      # once
ulabase data                   # the screens, on the list of your services
ulabase data --srv c0ffee      # on one of them
```

In the folder of an app it opens the service of `development` in `ulabase.json`; `--env production` opens the
one of production.

**You are an administrator of the service you open**: no permission limits what you read, change or delete.
Ulabase gives the command a token for the service that lasts minutes and stays in memory. An
Enterprise service has more than one database, and this command does not open it.

## For a script

| Command | What it does |
|---|---|
| `ulabase data ls` | Lists the collections |
| `ulabase data ls orders` | Shows its documents, the newest first. `--page 2` shows more; `--filter`, `--sort` and `--keys` take JSON |
| `ulabase data get orders 42` | Prints a document, whole, as JSON: `… > order.json` |
| `ulabase data new orders` | Writes a document in your editor, or reads it from a pipe: `… < order.json` |
| `ulabase data edit orders 42` | Replaces a document, whole |
| `ulabase data patch orders 42` | Sends an update of a document: only what changes |
| `ulabase data rm orders 42` | Deletes one, after asking; `--yes` does not ask |

To change a document from a script, read it, change the file and send it back:

```
ulabase data get orders 42 > order.json
ulabase data edit orders 42 < order.json
```

The `_etag` in the file says which version you read. If somebody changed the document after that, `edit`
writes nothing and says so: read it again. Without an `_etag` in the file, `edit` replaces the document as
it is now.

`--json` prints the result as JSON. The commands that write open the editor in `$VISUAL` or `$EDITOR`, else
Neovim, Vim or `vi`.

## The screens

A letter acts at once, on the row under the cursor. The last line of each screen says which ones work.
In a window at least 100 columns wide, the selected document is beside the list.

| Key | What it does |
|---|---|
| `c` | Creates |
| `u` | Updates a document: you write it whole |
| `m` | Patches (modifies) a document: you write what changes |
| `t` | Writes one text of a document, on its own |
| `d` | Deletes a document. It asks first: `y` confirms |
| `v` | Switches between the texts made to be read and the JSON as it is |
| Enter | Opens the row: a service, a collection, a document |
| Backspace or Esc | Goes back |
| `f` | Filter, sort and keys: which documents, in which order, which fields |
| `n`, `p` | The next page, the previous one |
| `g` | Goes to a page: type its number |
| `r` | Reads again, and counts again |
| Up, Down, Page Up, Page Down, Home, End | Move |
| Left, Right | Show the other fields of the documents |
| Ctrl+X | Leaves |

Where there is something to type, letters and Backspace belong to the text: Tab moves between the
fields, Enter sends, Ctrl+U clears a field and Esc goes back.

## Writing documents

A document opens in an editor inside the command: JSON in colors, with the numbers of the lines. The first
mistake is pointed at while you type, with its line. `c` opens it empty.

| Key | What it does |
|---|---|
| Ctrl+S | Saves: sends the document to the service |
| Ctrl+F | Formats the JSON. The values stay as you wrote them |
| Tab | Suggests the names that fit where the cursor is |
| Ctrl+Z, Ctrl+Y | Undo, redo |
| Ctrl+E | Opens the text in your own editor, and brings back what you write there |
| Esc | Closes the suggestions, then goes back. It asks first when you wrote something |

**Suggestions** open by themselves while you type a name: the arrows choose, Tab or Enter takes one. They
are the fields of the collection, read from the documents seen so far, and in a patch also the operators
of MongoDB. Each operator is written with what goes after it: take `$inc` and the cursor is between its
braces, with the fields to choose from.

A document that the service refuses stays in the editor, with the reason under it.

There are two ways to change one. **Update** (`u`) opens the whole document and puts what you write in its
place: a field you take out is gone. **Patch** (`p`) opens an empty update, with the document beside it
to look at: the fields you name change and the others stay, and the operators of MongoDB work.

```json
{ "price": 12, "$inc": { "stock": -1 }, "$push": { "tags": "new" }, "$unset": { "old": "" } }
```

If somebody else changed the document in the meantime nothing is written, and the command says so.

## Reading documents

### Long texts

A long text is hard to read as a JSON string, so it comes out of it: under the name of its field, with
lines broken between the words. Its format is recognized from what it holds. With few signs it stays a
plain text.

| Format | How it is shown |
|---|---|
| Markdown | Headings, lists, bold, code and links, without their marks. Tables stay as written |
| XML, HTML | Laid out again, with tags and attributes in colors |
| JSON inside a string | Laid out again, in colors |

`v` shows the JSON as it is. Beside the list a text shows its first lines; open the document to read it all.

`t` opens one text in the editor, with its real lines, and saves that field only. With more than one it
asks which.

### Queries

`f` opens three fields, each a JSON document as MongoDB takes it. Leave one blank to do without it.

They are in colors and suggest names as the editor does: the fields of the collection, and in the filter
the operators too, such as `$gt`, `$in` and `$or`. Type the first letter: the braces come by themselves. Tab
takes a suggestion, or goes to the next field when there is none.

| Field | Example |
|---|---|
| Filter | `{"city": "Rome"}`, `{"total": {"$gt": 100}}` |
| Sort | `{"total": -1}` from the highest. Without it, the newest first |
| Keys | `{"title": 1}` for that field only, `{"notes": 0}` for all the others |

A page is as long as the window, up to 100 documents. The command keeps one page at a time, and counts the
documents when the filter changes, after a write and with `r`. With a sort, the `_id` decides among the
documents with the same value, so that no page repeats or skips one. On a big collection a far page is
slow to come: a filter gets there sooner.

Keys hold for what you see. Update and patch always read the whole document.

## When a write fails

The editor stays open with what you wrote, and says what to correct.

| What happened | What you see |
|---|---|
| The document does not match the schema | Each field that is wrong, on its own line |
| A constraint is broken | Its message, its name, and the documents that break it |
| The same `_id`, or a value that must be unique | The value, and the index |
| Somebody changed the document after you opened it | A question: save yours over it, or go back to the editor |
| Two writes at the same moment | Nothing: it is sent again by itself, up to three times |
| No connection | Whether nothing was sent, or the write may have been made all the same |

## The collections of the platform

After your collections come those the platform keeps in every service. Their documents are not like the
others, and the command follows the rules of each, in the screens and in the commands.

| Collection | What to know |
|---|---|
| `users` | The service never returns a password. Update replaces the whole user, so it asks for a password and for the roles. Patch keeps the password if you do not name it |
| `acl` | `roles`, `predicate` and `priority` are required. `mongo` and `apiKeys` are written whole: the service checks them only so |
| `schemas` | Update only: a schema is never patched |
| `gql-apps` | `descriptor`, `schema` and `mappings` are required |
| `teams` | A team has an owner. One with other members is not deleted |
| `apiKeys` | Read, and delete to revoke. A key is issued by `POST /keys`, which shows it once |
| `auth_invitations`, `oauth_codes` | Read and delete: the service writes them |

The files of a bucket, such as `images.files`, can be read and deleted.

The password you write is in the clear on the screen until you save. 
