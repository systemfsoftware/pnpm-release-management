import { ForgeConfig, ForgeLive } from '@systemfsoftware/github-adapter'
import { Effect, Layer } from 'effect'
import * as Match from 'effect/Match'
import * as S from 'effect/Schema'
import { HttpServer, HttpServerRequest, HttpServerResponse } from 'effect/unstable/http'
import { PullWrite, ReleaseWrite } from './forge-emulator.schema.js'

export const OWNER = 'acme'
export const REPO = 'acme'

export interface Pull {
  readonly number: number
  readonly head: string
  readonly owner: string
  title: string
  body: string
  state: 'open' | 'closed'
  labels: ReadonlyArray<string>
}

export interface Release {
  readonly id: number
  readonly tag: string
  readonly body: string
  latest: boolean
}

export type HeadFilter = 'github-owner-qualified-only' | 'ignored'

export interface Seed {
  readonly pulls?: ReadonlyArray<Pull>
  readonly releases?: ReadonlyArray<Release>
  readonly headFilter?: HeadFilter
}

export interface StandIn {
  readonly pulls: Array<Pull>
  readonly releases: Array<Release>
  readonly listedHeads: Array<string>
}

const wireOf = (pull: Pull) => ({
  number: pull.number,
  title: pull.title,
  body: pull.body,
  state: pull.state,
  head: { ref: pull.head, repo: { owner: { login: pull.owner } } },
})

const listed = (pulls: ReadonlyArray<Pull>, head: string, filter: HeadFilter): ReadonlyArray<Pull> => {
  const open = pulls.filter((pull) => pull.state === 'open')
  if (filter === 'ignored' || head.includes(':') === false) return open
  return open.filter((pull) => `${pull.owner}:${pull.head}` === head)
}

const root = `/repos/${OWNER}/${REPO}`
const pullPath = new RegExp(`^${root}/pulls/(\\d+)$`)
const labelsPath = new RegExp(`^${root}/issues/(\\d+)/labels$`)
const releasePath = new RegExp(`^${root}/releases/(\\d+)$`)
const taggedPath = `${root}/releases/tags/`

const notFound = (method: string, pathname: string) =>
  HttpServerResponse.jsonUnsafe({ message: `no route for ${method} ${pathname}` }, { status: 404 })

const releases = (standIn: StandIn, method: string, pathname: string) =>
  Effect.gen(function*() {
    const request = yield* HttpServerRequest.HttpServerRequest
    const written = Effect.orDie(Effect.flatMap(request.text, S.decodeUnknownEffect(ReleaseWrite)))
    if (method === 'GET' && pathname.startsWith(taggedPath)) {
      const tag = decodeURIComponent(pathname.slice(taggedPath.length))
      const found = standIn.releases.find((release) => release.tag === tag)
      if (found === undefined) return notFound(method, pathname)
      return HttpServerResponse.jsonUnsafe({ id: found.id })
    }
    if (method === 'POST' && pathname === `${root}/releases`) {
      const body = yield* written
      const created: Release = {
        id: standIn.releases.length + 1,
        tag: body.tag_name ?? '',
        body: body.body ?? '',
        latest: body.make_latest === 'true',
      }
      standIn.releases.push(created)
      return HttpServerResponse.jsonUnsafe({ id: created.id }, { status: 201 })
    }
    const release = standIn.releases.find((candidate) => candidate.id === Number(releasePath.exec(pathname)?.[1]))
    if (method === 'PATCH' && release !== undefined) {
      release.latest = (yield* written).make_latest === 'true'
      return HttpServerResponse.jsonUnsafe({ id: release.id })
    }
    return notFound(method, pathname)
  })

const respond = (standIn: StandIn, filter: HeadFilter) =>
  Effect.gen(function*() {
    const request = yield* HttpServerRequest.HttpServerRequest
    const url = new URL(request.url, 'http://stand-in')
    if (url.pathname.startsWith(`${root}/releases`)) {
      return yield* releases(standIn, request.method, url.pathname)
    }
    const written = Effect.orDie(Effect.flatMap(request.text, S.decodeUnknownEffect(PullWrite)))
    if (request.method === 'GET' && url.pathname === `${root}/pulls`) {
      const head = url.searchParams.get('head') ?? ''
      standIn.listedHeads.push(head)
      return HttpServerResponse.jsonUnsafe(listed(standIn.pulls, head, filter).map(wireOf))
    }
    if (request.method === 'POST' && url.pathname === `${root}/pulls`) {
      const body = yield* written
      const created: Pull = {
        number: Math.max(0, ...standIn.pulls.map((pull) => pull.number)) + 1,
        head: body.head ?? '',
        owner: OWNER,
        title: body.title ?? '',
        body: body.body ?? '',
        state: 'open',
        labels: [],
      }
      standIn.pulls.push(created)
      return HttpServerResponse.jsonUnsafe(wireOf(created), { status: 201 })
    }
    const pullNumbered = (path: RegExp) =>
      standIn.pulls.find((candidate) => candidate.number === Number(path.exec(url.pathname)?.[1]))
    const pull = pullNumbered(pullPath)
    if (request.method === 'PATCH' && pull !== undefined) {
      const body = yield* written
      pull.title = body.title ?? pull.title
      pull.body = body.body ?? pull.body
      if (body.state === 'closed') pull.state = 'closed'
      return HttpServerResponse.jsonUnsafe(wireOf(pull))
    }
    const labelled = pullNumbered(labelsPath)
    if (request.method === 'POST' && labelled !== undefined) {
      labelled.labels = (yield* written).labels ?? []
      return HttpServerResponse.jsonUnsafe(labelled.labels.map((name) => ({ name })))
    }
    return notFound(request.method, url.pathname)
  })

/** A GitHub REST host on a loopback port that the real forge adapter talks to. Needs a test HttpServer. */
export const standInGitHub = (seed: Seed) =>
  Effect.gen(function*() {
    const standIn: StandIn = {
      pulls: (seed.pulls ?? []).map((pull) => ({ ...pull })),
      releases: (seed.releases ?? []).map((release) => ({ ...release })),
      listedHeads: [],
    }
    yield* HttpServer.serveEffect(respond(standIn, seed.headFilter ?? 'github-owner-qualified-only'))
    const server = yield* HttpServer.HttpServer
    const port = yield* Match.value(server.address).pipe(
      Match.tag('TcpAddress', (address) => Effect.succeed(address.port)),
      Match.orElse(() => Effect.die(new Error('the stand-in is not listening on TCP'))),
    )
    const forge = Layer.provide(
      ForgeLive,
      Layer.succeed(ForgeConfig, { token: 'test-token', baseUrl: `http://127.0.0.1:${String(port)}` }),
    )
    return { ...standIn, forge }
  })
