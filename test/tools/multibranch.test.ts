// A multibranch branch whose name holds a slash is one path segment in
// Jenkins ("job/repo/job/feature%2Fx"), not two folders. The old client split
// every slash into "/job/", so "repo/feature/x" 404ed on every tool.
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest"
import {
  installFakeJenkins,
  type FakeJenkins,
} from "../helpers/fake-jenkins.js"
import { makeClient } from "../helpers/client.js"
import { toolHandlers } from "../../src/tool-handlers.js"

const BRANCH = "repo/feature/x"
let fake: FakeJenkins
let client: ReturnType<typeof makeClient>

beforeEach(() => {
  fake = installFakeJenkins()
  client = makeClient()
})
afterEach(() => vi.unstubAllGlobals())

describe("a multibranch branch with a slash in its name", () => {
  it("resolves for build status, through the branch's real path", async () => {
    const build = await toolHandlers.jenkins_get_build_status(client, {
      jobName: BRANCH,
      buildNumber: 4,
    })
    expect(build).toMatchObject({ id: "4", result: "SUCCESS" })
    expect(fake.requests.at(-1)!.path).toBe(
      "/job/repo/job/feature%2Fx/4/api/json",
    )
  })

  it("resolves for the last build, recent builds and the console log", async () => {
    expect(
      await toolHandlers.jenkins_get_job_status(client, { jobName: BRANCH }),
    ).toMatchObject({ id: "4" })
    expect(
      await toolHandlers.jenkins_get_recent_builds(client, {
        jobName: BRANCH,
        limit: 1,
      }),
    ).toHaveLength(1)
    const log = await toolHandlers.jenkins_get_console_log(client, {
      jobName: BRANCH,
    })
    expect(log.text).toBe("branch log\n")
  })

  it("resolves for a trigger, posting to the branch", async () => {
    await toolHandlers.jenkins_trigger_build(client, { jobName: BRANCH })
    const post = fake.requests.find((r) => r.method === "POST")!
    expect(post.path).toBe("/job/repo/job/feature%2Fx/build")
  })

  it("walks the hierarchy once, then goes straight to the cached path", async () => {
    await toolHandlers.jenkins_get_build_status(client, {
      jobName: BRANCH,
      buildNumber: 4,
    })
    const before = fake.requests.length
    await toolHandlers.jenkins_get_build_status(client, {
      jobName: BRANCH,
      buildNumber: 4,
    })
    expect(fake.requests.length - before).toBe(1)
  })

  it("still reports a branch that does not exist as missing", async () => {
    await expect(
      toolHandlers.jenkins_get_build_status(client, {
        jobName: "repo/feature/nope",
        buildNumber: 1,
      }),
    ).rejects.toMatchObject({ code: "JOB_NOT_FOUND" })
  })
})

// A folder or multibranch project has no builds of its own. Jenkins answers
// its lastBuild with a 404, or (2.580, multibranch) with a redirect loop that
// fetch reports only as "fetch failed". Both must name the container and what
// it holds, not read as a network failure or a never-built job.
describe("the last build of a container", () => {
  it("names a multibranch project and its branches on a 404", async () => {
    await expect(
      toolHandlers.jenkins_get_job_status(client, { jobName: "repo" }),
    ).rejects.toMatchObject({
      code: "JOB_IS_CONTAINER",
      message:
        "repo is a multibranch project, which has no builds of its own; pass one of its branches as jobName. It contains: repo/feature/x.",
    })
  })

  it("names a folder and its jobs", async () => {
    await expect(
      toolHandlers.jenkins_get_job_status(client, { jobName: "Team" }),
    ).rejects.toMatchObject({
      code: "JOB_IS_CONTAINER",
      message: expect.stringContaining("Team is a folder") as unknown,
    })
  })

  it("names a multibranch project when lastBuild redirects until fetch fails", async () => {
    const answer = fake.fetch.getMockImplementation()!
    fake.fetch.mockImplementation(async (input: unknown, init?: unknown) => {
      if (String(input).includes("/job/repo/lastBuild/"))
        throw new TypeError("fetch failed")
      return answer(input, init)
    })
    const err = await toolHandlers
      .jenkins_get_job_status(client, { jobName: "repo" })
      .catch((e: unknown) => e)
    expect(err).toMatchObject({ code: "JOB_IS_CONTAINER" })
    expect((err as Error).message).toContain("repo/feature/x")
  })

  it("leaves a real network failure on a job as it was", async () => {
    const answer = fake.fetch.getMockImplementation()!
    fake.fetch.mockImplementation(async (input: unknown, init?: unknown) => {
      if (String(input).includes("/job/app/lastBuild/"))
        throw new TypeError("fetch failed")
      return answer(input, init)
    })
    await expect(
      toolHandlers.jenkins_get_job_status(client, { jobName: "app" }),
    ).rejects.toThrow("fetch failed")
  })

  it("still tells a never-built job and a missing one apart", async () => {
    await expect(
      toolHandlers.jenkins_get_job_status(client, { jobName: "empty" }),
    ).rejects.toMatchObject({ code: "NO_BUILDS" })
    await expect(
      toolHandlers.jenkins_get_job_status(client, { jobName: "nope" }),
    ).rejects.toMatchObject({ code: "JOB_NOT_FOUND" })
  })
})
