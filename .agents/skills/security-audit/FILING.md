# Filing security findings

How a security finding becomes an issue of `oficonsortium/opencollective-security` (private): its
fingerprint, the duplicate check, the issue itself, its severity and its labels. Used by
`security-audit` and by every skill that files or triages security issues. File only what the
operator approved; never put a security finding, its test or its exploit path in a public
repository, commit message or pull request.

## Fingerprint

`oc:<target>:<class>:<canonical-ref>`, stable across runs, on the first line of the issue body:

```html
<!-- oc-fingerprint: oc:api:2fa:graphql.v2.mutation.editVendor.payoutMethod -->
```

- `<target>`: `api`, `frontend`, `rest`, `pdf` or `images`.
- `<class>`: a short kebab-case weakness class: `authz`, `idor`, `private-data`, `ledger`,
  `injection`, `2fa`, `scope`, ...
- `<canonical-ref>`: the dotted code location of the missing control: a GraphQL field or
  mutation, a file and export, or a route, plus a short qualifier when one location holds
  several findings. No line numbers, dates or severities.

## Duplicates

A finding is known when an issue, open or closed, or a report under review has the same root
cause, even through another entry point. `KNOWN.md` (from `scripts/context.mjs`) lists them all
with their fingerprints, plus the team's rulings and the candidates past audits refuted.

- **Same fingerprint or same root cause:** comment on that issue with the new evidence. Never a
  new issue.
- **A closed issue whose fix is bypassed:** a new issue that names the closed one, only with a
  proof against the current code.
- **A different root cause next to a known issue:** a new issue that names the known one.
- **A ruling says it is intended or not in production:** not a finding.
- **A report under review covers it:** not filed: the report's own issue will be. Tell the
  operator which report.

## The issue

Type **Bug**; title in plain words, `<Who> can <do what> ...`, at most about 230 characters,
with no code names unless needed. The body, in this order:

````markdown
<!-- oc-fingerprint: oc:api:<class>:<canonical-ref> -->

**Report ID:** `harness`

**Reporter:** security-audit (run `<run-id>`)

**Affected service:** `opencollective-api`

**Status:** Confirmed (local PoC, YYYY-MM-DD) | Partially confirmed (local PoC, YYYY-MM-DD)

**Working severity:** High

**Related:** oficonsortium/opencollective-security#N (how it differs, in a few words)

## Summary

Who can do what to whom, and which control is missing.

## Impact

- **Affected:** who or what.
- **Gained:** what the principal gets: money, data, rights.
- **Prerequisites:** the principal and the state needed.
- **Limits:** what it does not give.
- **Not established:** everything the proof stubbed, seeded with fixtures or did not run.

## Affected components

- `path:line` - what this line does.

## Reproduction

1. The steps as the proof performs them.

The key lines of the test output, then how to run it: copy the test to `test/security-poc/` in
`opencollective-api` and run `npm test -- test/security-poc/<file>`.

## Suggested fix

- The narrowest change at the last trusted decision point, plus a regression test from the proof.

## PoC source

Mocha test from audit run `<run-id>` (API commit `<sha>`).

<details><summary><code>&lt;candidate&gt;.test.ts</code></summary>

```ts
the test
```

</details>
````

Plain, direct English; hyphens, never em or en dashes; every issue reference as
`owner/repo#number`; no real people, emails or production data; no `@` mentions. The date in
**Status** is the day the proof ran, not the date in the run id.

## A comment

New evidence for a known issue: only what the issue does not hold yet, same style rules, no
fingerprint line.

```markdown
**Reporter:** security-audit (run `<run-id>`)

**Status:** Confirmed (local PoC, YYYY-MM-DD)

**Working severity:** Medium (unchanged) | High (was Medium: why, in a few words)

## <What it adds: the field, entry point or state, in a few words>

Who does what through it, with `path:line`, and why the issue's fix covers it or not.

## Proof

The steps, the key lines of the test output, and how to run it.

**Not established:** everything the proof stubbed, seeded with fixtures or did not run.

<details><summary><code>&lt;candidate&gt;.test.ts</code></summary> the test </details>
```

Several pieces of evidence for one issue go in one comment, one `##` section each.
`scripts/file-issue.sh <run-dir> <candidate> comment <n>` posts it.

## Severity

What the proof shows sets the severity, never what the hunter guessed. Between two, the lower.

- **critical:** anyone, logged in or not, takes money, takes over accounts, or reads sensitive
  data in bulk.
- **high:** a lower-trust principal fully defeats a control over money, payout details, private
  data or admin rights of accounts they do not control.
- **medium:** a real boundary violation with narrow reach, uncommon preconditions or limited
  data.
- **low:** a small disclosure, or an effect that takes sustained effort for little gain.

## Labels

Existing labels only (`gh label list -R oficonsortium/opencollective-security --limit 300`):
`source > harness`; `service > api`, `frontend`, `rest` or `pdf`; `severity > critical`, `high`,
`medium` or `low`; every matching `type > *` and `scope > *`. A high or critical issue also
becomes a sub-issue of the tracking issue (`SECURITY_TRACKING_ISSUE` in the security repo's
`.env.example`). `scripts/file-issue.sh` does all of this for one finding.
