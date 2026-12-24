import { Cell } from '@systemfsoftware/effect-cell-types'
import { Gherkin, Given, it, layer, makeFeature, Then, When } from '@systemfsoftware/effect-gherkin-spec'
import { RelativePath, RepoRoot } from '@systemfsoftware/release-language'
import {
  PinRefusal,
  pinRootManifestCell,
  type PinRootManifestInput,
  PinRootManifestInput as PinInputSchema,
} from '@systemfsoftware/version-engine'
import { Effect, Layer } from 'effect'
import * as Match from 'effect/Match'
import * as Result from 'effect/Result'
import * as S from 'effect/Schema'
import { expect } from 'vitest'
import { makeFakeSurfaceStore } from './__fixtures__/FakeSurfaceStore.js'
import { makeFakeWorkspaceStore } from './__fixtures__/FakeWorkspaceStore.js'

const Feature = makeFeature({ it, layer })

const brandPath = (path: string) => Result.getOrThrow(S.decodeUnknownResult(RelativePath)(path))
const brandRoot = (root: string) => Result.getOrThrow(S.decodeUnknownResult(RepoRoot)(root))
const pinInputOf = (input: unknown): PinRootManifestInput =>
  Result.getOrThrow(S.decodeUnknownResult(PinInputSchema)(input))

const failUnexpected = (message: string): never => {
  throw new Error(message)
}

Feature('Versioning packages').body(({ scenario }) => {
  {
    const original = `${JSON.stringify({ name: 'app', version: '1.0.0' }, null, 2)}\n`
    const workspace = makeFakeWorkspaceStore(
      [],
      brandRoot('/test'),
      new Map([[brandPath('package.json'), original]]),
    )
    const surfaces = makeFakeSurfaceStore()
    const live = Layer.mergeAll(workspace.layer, surfaces.layer)
    scenario(
      'A repin persists the rewritten manifest',
      { scenarioLayer: live },
      Gherkin.Do.pipe(
        Given('a root manifest behind the requested version')(
          'input',
          () =>
            Effect.succeed(
              pinInputOf({ manifest: 'package.json', requestedVersion: '1.2.3', suffixes: ['linux-x64'] }),
            ),
        ),
        When('the root manifest is pinned')(
          'outcome',
          (s) =>
            Effect.match(Cell.run(Cell.provide(pinRootManifestCell, live), s.input), {
              onFailure: (refusal) => ({ _tag: 'refused' as const, refusal }),
              onSuccess: (decision) => ({ _tag: 'decided' as const, decision }),
            }),
        ),
        Then('every pin and the version land in one text')((s) => {
          Match.value(s.outcome).pipe(
            Match.tag('decided', (decided) =>
              Match.value(decided.decision).pipe(
                Match.tag('WorkspaceVersionRepinned', (repinned) => {
                  expect(repinned.version).toEqual('1.2.3')
                  expect([...repinned.pins]).toEqual(['app-linux-x64'])
                  expect(repinned.text.includes('"app-linux-x64": "1.2.3"')).toEqual(true)
                  expect(surfaces.state.rootManifests.get(brandPath('package.json'))).toEqual(repinned.text)
                  expect(workspace.state.files.get(brandPath('package.json'))).toEqual(original)
                }),
                Match.tag('WorkspaceVersionAlreadyCurrent', () => failUnexpected('expected a repin')),
                Match.exhaustive,
              )),
            Match.tag('refused', () => failUnexpected('expected a pin decision')),
            Match.exhaustive,
          )
        }),
      ),
    )
  }

  {
    const original = `${JSON.stringify({ name: 'a', version: '0.0.0' }, null, 2)}\n`
    const workspace = makeFakeWorkspaceStore(
      [],
      brandRoot('/test'),
      new Map([[brandPath('package.json'), original]]),
    )
    const surfaces = makeFakeSurfaceStore()
    const live = Layer.mergeAll(workspace.layer, surfaces.layer)
    scenario(
      'Two targets sharing the suffix "0" are refused before any pin is written',
      { scenarioLayer: live },
      Gherkin.Do.pipe(
        Given('a repin naming the suffix "0" twice')(
          'input',
          () =>
            Effect.succeed(
              pinInputOf({ manifest: 'package.json', requestedVersion: '0.0.0', suffixes: ['0', '0'] }),
            ),
        ),
        When('the root manifest is pinned')(
          'outcome',
          (s) =>
            Effect.match(Cell.run(Cell.provide(pinRootManifestCell, live), s.input), {
              onFailure: (refusal) => ({ _tag: 'refused' as const, refusal }),
              onSuccess: (decision) => ({ _tag: 'decided' as const, decision }),
            }),
        ),
        Then('the duplicate suffix is named and nothing is written')((s) => {
          Match.value(s.outcome).pipe(
            Match.tag('refused', (refused) => {
              Match.value(refused.refusal).pipe(
                Match.tag('SchemaError', (error) => {
                  expect(error.message).toContain('target suffix "0" is declared more than once')
                }),
                Match.orElse((other) => failUnexpected(`expected a schema refusal, got ${other._tag}`)),
              )
              expect(surfaces.state.rootManifests.size).toEqual(0)
            }),
            Match.tag('decided', () => failUnexpected('expected a refusal')),
            Match.exhaustive,
          )
        }),
      ),
    )
  }

  {
    const original = `${JSON.stringify({ name: 'app', version: '1.0.0' }, null, 2)}\n`
    const workspace = makeFakeWorkspaceStore(
      [],
      brandRoot('/test'),
      new Map([[brandPath('package.json'), original]]),
    )
    const surfaces = makeFakeSurfaceStore()
    const live = Layer.mergeAll(workspace.layer, surfaces.layer)
    scenario(
      'A dry run reports the repin without persisting',
      { scenarioLayer: live },
      Gherkin.Do.pipe(
        Given('a root manifest behind the requested version')('input', () =>
          Effect.succeed(pinInputOf({
            manifest: 'package.json',
            requestedVersion: '1.2.3',
            suffixes: ['linux-x64'],
            dryRun: true,
          }))),
        When('the root manifest is pinned as a dry run')(
          'outcome',
          (s) =>
            Effect.match(Cell.run(Cell.provide(pinRootManifestCell, live), s.input), {
              onFailure: (refusal) => ({ _tag: 'refused' as const, refusal }),
              onSuccess: (decision) => ({ _tag: 'decided' as const, decision }),
            }),
        ),
        Then('the repin is reported and nothing is written')((s) => {
          Match.value(s.outcome).pipe(
            Match.tag('decided', (decided) =>
              Match.value(decided.decision).pipe(
                Match.tag('WorkspaceVersionRepinned', () => {
                  expect(surfaces.state.rootManifests.size).toEqual(0)
                }),
                Match.tag('WorkspaceVersionAlreadyCurrent', () => failUnexpected('expected a repin report')),
                Match.exhaustive,
              )),
            Match.tag('refused', () => failUnexpected('expected a pin decision')),
            Match.exhaustive,
          )
        }),
      ),
    )
  }

  {
    const text = `${
      JSON.stringify(
        {
          name: 'app',
          version: '1.2.3',
          optionalDependencies: { 'app-linux-x64': '1.2.3' },
        },
        null,
        2,
      )
    }\n`
    const workspace = makeFakeWorkspaceStore(
      [],
      brandRoot('/test'),
      new Map([[brandPath('package.json'), text]]),
    )
    const surfaces = makeFakeSurfaceStore()
    const live = Layer.mergeAll(workspace.layer, surfaces.layer)
    scenario(
      'An already-pinned manifest reports current',
      { scenarioLayer: live },
      Gherkin.Do.pipe(
        Given('a root manifest already carrying the requested pins')(
          'input',
          () =>
            Effect.succeed(
              pinInputOf({ manifest: 'package.json', requestedVersion: '1.2.3', suffixes: ['linux-x64'] }),
            ),
        ),
        When('the root manifest is pinned')(
          'outcome',
          (s) =>
            Effect.match(Cell.run(Cell.provide(pinRootManifestCell, live), s.input), {
              onFailure: (refusal) => ({ _tag: 'refused' as const, refusal }),
              onSuccess: (decision) => ({ _tag: 'decided' as const, decision }),
            }),
        ),
        Then('the stored text is returned byte-identically')((s) => {
          Match.value(s.outcome).pipe(
            Match.tag('decided', (decided) =>
              Match.value(decided.decision).pipe(
                Match.tag('WorkspaceVersionAlreadyCurrent', (current) => {
                  expect(current.text).toEqual(text)
                  expect(surfaces.state.rootManifests.size).toEqual(0)
                }),
                Match.tag('WorkspaceVersionRepinned', () => failUnexpected('expected the current report')),
                Match.exhaustive,
              )),
            Match.tag('refused', () => failUnexpected('expected a pin decision')),
            Match.exhaustive,
          )
        }),
      ),
    )
  }

  {
    const workspace = makeFakeWorkspaceStore(
      [],
      brandRoot('/test'),
      new Map([
        [brandPath('package.json'), `${JSON.stringify({ name: 'app', version: 'bogus' }, null, 2)}\n`],
        [brandPath('broken.json'), 'not json{{{'],
      ]),
    )
    const surfaces = makeFakeSurfaceStore()
    const live = Layer.mergeAll(workspace.layer, surfaces.layer)
    scenario(
      'An unusable version is refused',
      { scenarioLayer: live },
      Gherkin.Do.pipe(
        Given('a manifest carrying an unusable version')(
          'input',
          () =>
            Effect.succeed(pinInputOf({ manifest: 'package.json', requestedVersion: 'nope', suffixes: ['linux-x64'] })),
        ),
        When('the root manifest is pinned')(
          'outcome',
          (s) =>
            Effect.match(Cell.run(Cell.provide(pinRootManifestCell, live), s.input), {
              onFailure: (refusal) => ({ _tag: 'refused' as const, refusal }),
              onSuccess: (decision) => ({ _tag: 'decided' as const, decision }),
            }),
        ),
        Then('the given text is refused as unusable')((s) => {
          Match.value(s.outcome).pipe(
            Match.tag('refused', (refused) => {
              const refusal = S.decodeUnknownSync(PinRefusal)(refused.refusal)
              Match.value(refusal).pipe(
                Match.tag('PinVersionUnusable', (unusable) => {
                  expect(unusable.given).toEqual('nope')
                }),
                Match.tag('PinDistributionMissing', () => failUnexpected('expected an unusable version')),
                Match.tag('PinManifestInvalid', () => failUnexpected('expected an unusable version')),
                Match.exhaustive,
              )
            }),
            Match.tag('decided', () => failUnexpected('expected a refusal')),
            Match.exhaustive,
          )
        }),
      ),
    )
  }

  {
    const workspace = makeFakeWorkspaceStore(
      [],
      brandRoot('/test'),
      new Map([
        [brandPath('package.json'), `${JSON.stringify({ name: 'app', version: 'bogus' }, null, 2)}\n`],
        [brandPath('broken.json'), 'not json{{{'],
      ]),
    )
    const surfaces = makeFakeSurfaceStore()
    const live = Layer.mergeAll(workspace.layer, surfaces.layer)
    scenario(
      'A typoed version is refused over a usable declared version',
      { scenarioLayer: live },
      Gherkin.Do.pipe(
        Given('a usable declared version with a typoed request')('input', () =>
          Effect.succeed(
            pinInputOf({ manifest: 'package.json', requestedVersion: '1.0.0.0-typo', suffixes: ['linux-x64'] }),
          )),
        When('the root manifest is pinned')(
          'outcome',
          (s) =>
            Effect.match(Cell.run(Cell.provide(pinRootManifestCell, live), s.input), {
              onFailure: (refusal) => ({ _tag: 'refused' as const, refusal }),
              onSuccess: (decision) => ({ _tag: 'decided' as const, decision }),
            }),
        ),
        Then('the typo is refused as unusable')((s) => {
          Match.value(s.outcome).pipe(
            Match.tag('refused', (refused) => {
              const refusal = S.decodeUnknownSync(PinRefusal)(refused.refusal)
              Match.value(refusal).pipe(
                Match.tag('PinVersionUnusable', (unusable) => {
                  expect(unusable.given).toEqual('1.0.0.0-typo')
                }),
                Match.tag('PinDistributionMissing', () => failUnexpected('expected an unusable version')),
                Match.tag('PinManifestInvalid', () => failUnexpected('expected an unusable version')),
                Match.exhaustive,
              )
            }),
            Match.tag('decided', () => failUnexpected('expected a refusal')),
            Match.exhaustive,
          )
        }),
      ),
    )
  }

  {
    const workspace = makeFakeWorkspaceStore(
      [],
      brandRoot('/test'),
      new Map([
        [brandPath('package.json'), `${JSON.stringify({ name: 'app', version: 'bogus' }, null, 2)}\n`],
        [brandPath('broken.json'), 'not json{{{'],
      ]),
    )
    const surfaces = makeFakeSurfaceStore()
    const live = Layer.mergeAll(workspace.layer, surfaces.layer)
    scenario(
      'Pinning without a distribution is refused',
      { scenarioLayer: live },
      Gherkin.Do.pipe(
        Given('a pin request with no distribution attached')(
          'input',
          () => Effect.succeed(pinInputOf({ manifest: 'package.json', requestedVersion: '1.2.3' })),
        ),
        When('the root manifest is pinned')(
          'outcome',
          (s) =>
            Effect.match(Cell.run(Cell.provide(pinRootManifestCell, live), s.input), {
              onFailure: (refusal) => ({ _tag: 'refused' as const, refusal }),
              onSuccess: (decision) => ({ _tag: 'decided' as const, decision }),
            }),
        ),
        Then('the missing distribution is refused')((s) => {
          Match.value(s.outcome).pipe(
            Match.tag('refused', (refused) => {
              const refusal = S.decodeUnknownSync(PinRefusal)(refused.refusal)
              Match.value(refusal).pipe(
                Match.tag('PinDistributionMissing', () => undefined),
                Match.tag('PinVersionUnusable', () => failUnexpected('expected a missing distribution')),
                Match.tag('PinManifestInvalid', () => failUnexpected('expected a missing distribution')),
                Match.exhaustive,
              )
            }),
            Match.tag('decided', () => failUnexpected('expected a refusal')),
            Match.exhaustive,
          )
        }),
      ),
    )
  }

  {
    const workspace = makeFakeWorkspaceStore(
      [],
      brandRoot('/test'),
      new Map([
        [brandPath('package.json'), `${JSON.stringify({ name: 'app', version: 'bogus' }, null, 2)}\n`],
        [brandPath('broken.json'), 'not json{{{'],
      ]),
    )
    const surfaces = makeFakeSurfaceStore()
    const live = Layer.mergeAll(workspace.layer, surfaces.layer)
    scenario(
      'An unreadable manifest is refused',
      { scenarioLayer: live },
      Gherkin.Do.pipe(
        Given('a manifest file holding broken text')(
          'input',
          () =>
            Effect.succeed(pinInputOf({ manifest: 'broken.json', requestedVersion: '1.2.3', suffixes: ['linux-x64'] })),
        ),
        When('the root manifest is pinned')(
          'outcome',
          (s) =>
            Effect.match(Cell.run(Cell.provide(pinRootManifestCell, live), s.input), {
              onFailure: (refusal) => ({ _tag: 'refused' as const, refusal }),
              onSuccess: (decision) => ({ _tag: 'decided' as const, decision }),
            }),
        ),
        Then('the file is refused as invalid')((s) => {
          Match.value(s.outcome).pipe(
            Match.tag('refused', (refused) => {
              const refusal = S.decodeUnknownSync(PinRefusal)(refused.refusal)
              Match.value(refusal).pipe(
                Match.tag('PinManifestInvalid', () => undefined),
                Match.tag('PinVersionUnusable', () => failUnexpected('expected an invalid manifest')),
                Match.tag('PinDistributionMissing', () => failUnexpected('expected an invalid manifest')),
                Match.exhaustive,
              )
            }),
            Match.tag('decided', () => failUnexpected('expected a refusal')),
            Match.exhaustive,
          )
        }),
      ),
    )
  }
})
