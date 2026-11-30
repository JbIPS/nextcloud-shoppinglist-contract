# Nextcloud shopping-list provider contract

A way for any Nextcloud app (a *consumer*, such as Cookbook) to push items into
any installed shopping-list app (a *provider*, such as Pantry) without the apps
sharing PHP code. Discovery goes through Nextcloud **capabilities**, and the
calls are plain **OCS HTTP** requests made as the logged-in user.

This repository holds only the specification: this document, the
[JSON Schemas](schema/) for every payload, and [examples](examples/) that the
schemas validate. No app needs to install anything from it at runtime.

- Current version: **1** (draft). See [CHANGELOG.md](CHANGELOG.md).
- Origin: [chenasraf/nextcloud-pantry#17](https://github.com/chenasraf/nextcloud-pantry/issues/17).

The key words "MUST", "MUST NOT", "SHOULD" and "MAY" are used as in
[RFC 2119](https://www.rfc-editor.org/rfc/rfc2119).

## 1. Discovery: capabilities

Each provider registers an `OCP\Capabilities\ICapability` (with
`IRegistrationContext::registerCapability()` in `Application::register()`). It
returns one block, nested under its **own app id**
([schema](schema/capability.schema.json), [example](examples/capability.json)):

```json
{
  "shoppinglist": {
    "providers": {
      "pantry": {
        "version": 1,
        "name": "Pantry",
        "endpoints": {
          "lists":    "/ocs/v2.php/apps/pantry/api/shoppinglist/v1/lists",
          "addItems": "/ocs/v2.php/apps/pantry/api/shoppinglist/v1/lists/{listId}/items"
        }
      }
    }
  }
}
```

| Field | Type | Meaning |
| --- | --- | --- |
| `version` | integer | Contract version the endpoints speak. |
| `name` | string | Display name for the provider picker. |
| `endpoints.lists` | string | Path of the [list operation](#21-list-target-lists). |
| `endpoints.addItems` | string | Path of the [add operation](#22-add-items). `{listId}` is its only placeholder. |

### Why nesting is safe

Core's `OC\CapabilitiesManager::getCapabilities()` merges every app's array with
`array_replace_recursive()` (checked on Nextcloud 34.0.6,
`lib/private/CapabilitiesManager.php`). String keys merge recursively, so
`shoppinglist.providers.pantry` and `shoppinglist.providers.<other app>` end up
side by side. A provider only overwrites another if they use the same app id.

Consequences for providers:

- Key the block by your app id, and never put a list (integer keys) under
  `shoppinglist` or `providers`, because `array_replace_recursive` would merge
  lists by index.
- Use `ICapability`, not `IPublicCapability`. The endpoints need a logged-in
  user, so anonymous clients have no use for the block.

### Reading it

- Frontend: `getCapabilities().shoppinglist?.providers` from
  `@nextcloud/capabilities` (served through initial state, no request needed).
- HTTP: `GET /ocs/v2.php/cloud/capabilities?format=json` with
  `OCS-APIRequest: true`.

Endpoint paths are **relative to the Nextcloud web root** and start with
`/ocs/v2.php/...`. A consumer prefixes them with the root URL (for example
`getRootUrl()` from `@nextcloud/router`), so instances served under a subpath
keep working.

## 2. Operations

All calls are OCS requests made as the logged-in user: the session cookie plus
the `requesttoken` header, or Basic auth or an app password, with
`OCS-APIRequest: true`. Responses use the OCS envelope
(`{ "ocs": { "meta": {...}, "data": ... } }`); the payloads below are the
`data` part. Send `Accept: application/json` or `?format=json`.

### 2.1 List target lists

`GET {endpoints.lists}` → `200`
([schema](schema/lists-response.schema.json), [example](examples/lists-response.json))

```json
[
  { "id": "12", "name": "Courses", "household": "Maison" },
  { "id": "7", "name": "Weekly groceries" }
]
```

| Field | Type | Required | Meaning |
| --- | --- | --- | --- |
| `id` | string | **yes** | List id, always a string so consumers don't depend on a provider's id type. |
| `name` | string | **yes** | Display name of the list. |
| `household` | string \| null | no | Label of the group the list belongs to (a household, a team, a folder…). |

- A provider MUST return only lists the current user **can add items to**.
- `household` is optional. A provider without such a grouping omits it or sends
  `null`. Consumers MUST treat a missing, `null` and empty `household` the same
  way: the list belongs to no group. They SHOULD only show the label when it
  helps tell lists apart, for example when the lists span several households.

### 2.2 Add items

`POST {endpoints.addItems}` with `{listId}` substituted (URL-encoded), and a
JSON body ([schema](schema/add-items-request.schema.json),
[example](examples/add-items-request.json)):

```json
{
  "items": [
    {
      "raw": "200 g de farine",
      "name": "farine",
      "quantity": 200,
      "unit": "g",
      "note": null,
      "source": { "app": "cookbook", "id": "42", "label": "Crêpes", "url": "/apps/cookbook/#/recipe/42" }
    }
  ]
}
```

| Field | Type | Required | Meaning |
| --- | --- | --- | --- |
| `raw` | string | **yes** | The line as the user sees it, unparsed. Used as the item name when `name` is missing or blank. |
| `name` | string \| null | no | Item name, parsed by the consumer. |
| `quantity` | number \| null | no | Amount, parsed by the consumer, ≥ 0. A JSON number, not a string. |
| `unit` | string \| null | no | Unit, parsed by the consumer. |
| `note` | string \| null | no | Free-text note for the item. |
| `source` | object \| null | no | Where the item comes from: `app`, `id`, `label`, `url`, all optional strings. |

- **Parsing belongs to the consumer.** It knows its own data (a recipe's
  ingredient format, its language) and sends the result as `name`, `quantity`
  and `unit`. Providers don't parse `raw`.
- `raw` stays required even when the consumer sends parsed fields. It is the
  fallback name for consumers that don't parse, and it keeps the original text
  available for future uses, such as showing it to the user or a later
  provider-side matching.
- `items` holds between 1 and 200 entries.
- The request is all or nothing: one invalid item rejects the whole request,
  and nothing is written.

#### Merging into existing items

A provider MAY **merge** an incoming item into an item that already exists on
the list instead of creating a new one, for example adding `farine` to a list
that already has a `farine` item. It MAY also merge several incoming items of
the same request into one. The provider alone decides when two items match;
the contract only fixes what a merge does:

- **Into a checked (done) item:** the provider reopens it (unchecks it) and
  sets its quantity to the incoming one. The old quantity was already bought,
  so it is replaced, not added to.
- **Into an open item:** the merge MUST NOT lose what the user sent. The
  provider combines the quantities when it can (`200 g` + `100 g` → `300 g`);
  when it can't (`200 g` and `1 cup`), it keeps both (for example
  `200 g + 1 cup`) or creates a separate item instead.
- A provider MUST NOT merge into a deleted item.
- The response reports every merge, so the consumer can tell the user.

A provider that never merges is fully compliant: it always answers with
`"merged": false`.

#### Response

Success → `201` ([schema](schema/add-items-response.schema.json),
[example](examples/add-items-response.json)):

```json
{
  "items": [
    { "id": "987", "merged": false },
    { "id": "654", "merged": true }
  ],
  "count": 2
}
```

- `items` has exactly one entry per request item, **in the same order**.
- `id` is the provider's id (a string) of the item that now holds that request
  item: a new item, or the existing item it was merged into. Two entries can
  share an id when the provider merged them together.
- `merged` is `true` when the request item was merged into an item that
  existed before the request, or into an item another entry of the same
  request created.
- `count` is the number of request items accepted, so always the length of
  `items`.

### 2.3 Errors

| Status | When |
| --- | --- |
| `400` | Validation failed. The OCS `meta.message` names the field, such as `items[3].raw is required`. |
| `401` | Not logged in. |
| `403` | The user can't add items to this list. |
| `404` | Unknown list. |
| `501` | Reserved: the provider no longer supports the requested contract version. |

## 3. Versioning

- The capability carries an integer `version`, and the URL carries the same
  version as a `/v1/` path segment.
- Adding optional fields doesn't need a version bump. Removing or renaming a
  field, or making an optional field required, means `v2`. A provider may
  advertise both versions while consumers migrate; how it would advertise both
  is an open question, for example `"versions": [1, 2]` with endpoints per
  version.
- Consumers ignore any provider whose `version` they don't support.
- Consumers and providers ignore fields they don't know.

## 4. Security

- Providers check per-list permissions themselves, on every call.
- `source` comes from the client and is **never trusted**. Providers must not
  turn `source.url` into a link without validating it, for example by
  rejecting `javascript:` URLs.
- Item text gets the provider's usual length limits and is escaped wherever it
  is displayed.
- Requests rely on Nextcloud's normal CSRF protection: the session plus
  `requesttoken`, or the `OCS-APIRequest` header.

## 5. Implementations

| App | Role | Notes |
| --- | --- | --- |
| [Pantry](https://github.com/chenasraf/nextcloud-pantry) | provider | Lists are Pantry checklists; `household` is the house name. Doesn't merge. |
| [Cookbook](https://github.com/nextcloud/cookbook) | consumer | "Send to shopping list" on a recipe. Its existing ingredient parser (used for yield scaling) can provide `quantity` and `unit`. |

## 6. Open questions

1. **Capability key name:** is `shoppinglist` the right shared key? It needs to
   be agreed across apps.
2. **Notifications and activity:** should a provider send one summary
   notification or activity entry for a bulk add ("12 items added from
   Cookbook") rather than one per item?
3. **Opting out of merges:** should a consumer be able to ask for new items
   only, for example with a request-level `"merge": false`? Adding it later is
   an optional field, so it doesn't need a version bump.

## Validating the examples

```sh
npm install --no-save ajv@8 ajv-formats@3
node scripts/validate.mjs
```
