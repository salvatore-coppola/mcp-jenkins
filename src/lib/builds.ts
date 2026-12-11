import { JenkinsClient } from "@kud/jenkins"
import { Errors, McpError } from "../common/index.js"
import { isNotFound, isTimeout, statusOf } from "./errors.js"
import { withJobPath } from "./paths.js"

// The exact set of fields normalizeBuild reads. Sent as a `tree` filter so
// Jenkins serialises these and nothing else — without one it returns the entire
// build record, changeset and all, of which we keep six values. See issue #18.
export const BUILD_FIELDS = "number,result,duration,timestamp,url,building"
const BUILD_TREE = `builds[${BUILD_FIELDS}]`

export interface NormalizedBuild {
  id: string
  result: "SUCCESS" | "FAILURE" | "ABORTED" | "RUNNING" | string
  durationMs: number
  timestamp: string // ISO
  url: string
}

export const normalizeBuild = (raw: any): NormalizedBuild => {
  const building = raw.building === true
  const result = building ? "RUNNING" : raw.result || "RUNNING"
  return {
    id: String(raw.number ?? raw.id ?? ""),
    result,
    durationMs: raw.duration ?? 0,
    timestamp: raw.timestamp
      ? new Date(raw.timestamp).toISOString()
      : new Date().toISOString(),
    url: raw.url || "",
  }
}

// A cheap read of the job record, to tell a missing job from a missing build.
export const jobExists = async (
  client: JenkinsClient,
  jobName: string,
): Promise<boolean> => {
  try {
    await withJobPath(client, jobName, (p) =>
      client.tree(`${p}/api/json`, "name"),
    )
    return true
  } catch (err) {
    if (isNotFound(err)) return false
    throw err
  }
}

// A 404 on a URL carrying the build number means the job is gone or the
// build is gone; the response alone cannot tell which, so ask once.
export const buildNotFoundError = async (
  client: JenkinsClient,
  jobName: string,
  buildNumber: number,
): Promise<McpError> =>
  (await jobExists(client, jobName))
    ? Errors.buildNotFound(jobName, buildNumber)
    : Errors.jobNotFound(jobName)

// A 404 on a build sub-resource (testReport, wfapi, artifact/…) can also mean
// the build exists and only the sub-resource is missing. Null hands that case
// back to the caller's fallback.
export const subResource404Error = async (
  client: JenkinsClient,
  jobName: string,
  buildNumber: number,
): Promise<McpError | null> => {
  try {
    await withJobPath(client, jobName, (p) =>
      client.tree(`${p}/${buildNumber}/api/json`, "number"),
    )
    return null
  } catch (err) {
    if (isNotFound(err)) return buildNotFoundError(client, jobName, buildNumber)
    throw err
  }
}

export const getRecentBuilds = async (
  client: JenkinsClient,
  jobName: string,
  limit = 5,
): Promise<NormalizedBuild[]> => {
  if (!Number.isInteger(limit) || limit < 1) {
    throw Errors.invalidInput("limit must be a positive whole number")
  }
  try {
    // The range suffix makes Jenkins do the slicing rather than expanding every
    // build the job has ever run. See issue #18.
    const raw = await withJobPath(client, jobName, (p) =>
      client.tree(`${p}/api/json`, `${BUILD_TREE}{0,${limit}}`),
    )
    if (!raw?.builds) return []
    return raw.builds.slice(0, limit).map(normalizeBuild)
  } catch (err) {
    if (isNotFound(err)) throw Errors.jobNotFound(jobName)
    throw err
  }
}

const CONTAINER_KINDS: [RegExp, string][] = [
  [/MultiBranchProject$/, "multibranch project"],
  [/OrganizationFolder$/, "organization folder"],
]
const MAX_LISTED_CHILDREN = 10

// A multibranch branch is named in the API as it appears in its URL segment
// ("feature%2Fx"); the caller passes it decoded, as "repo/feature/x".
const decodeName = (name: string): string => {
  try {
    return decodeURIComponent(name)
  } catch {
    return name
  }
}

// A folder or multibranch project has no builds of its own. Say so, and name
// what it holds, rather than let it read as a job that was never built.
const containerError = (
  jobName: string,
  item: { _class?: unknown; jobs: unknown[] },
): McpError => {
  const cls = typeof item._class === "string" ? item._class : ""
  const kind =
    CONTAINER_KINDS.find(([re]) => re.test(cls))?.[1] ?? "folder"
  const noun = kind === "multibranch project" ? "branches" : "jobs"
  const names = item.jobs
    .map((j) => (j as { name?: unknown })?.name)
    .filter((n): n is string => typeof n === "string" && n !== "")
    .map((n) => `${jobName}/${decodeName(n)}`)
  const listed = names.length
    ? ` It contains: ${names.slice(0, MAX_LISTED_CHILDREN).join(", ")}${names.length > MAX_LISTED_CHILDREN ? ", …" : ""}.`
    : ` It has no ${noun} yet.`
  return new McpError(
    "JOB_IS_CONTAINER",
    `${jobName} is a ${kind}, which has no builds of its own; pass one of its ${noun} as jobName.${listed}`,
    400,
  )
}

// What the item named jobName is, read once: missing, a container (folder,
// multibranch project) with its children, or a job.
const readItem = async (
  client: JenkinsClient,
  jobName: string,
): Promise<
  | { kind: "missing" }
  | { kind: "container"; item: { _class?: unknown; jobs: unknown[] } }
  | { kind: "job" }
> => {
  try {
    const item = await withJobPath(client, jobName, (p) =>
      client.tree(
        `${p}/api/json`,
        `_class,jobs[name]{0,${MAX_LISTED_CHILDREN + 1}}`,
      ),
    )
    return Array.isArray(item?.jobs)
      ? { kind: "container", item }
      : { kind: "job" }
  } catch (err) {
    if (isNotFound(err)) return { kind: "missing" }
    throw err
  }
}

// The lastBuild URL 404s both when the job is gone and when it has never been
// built; a never-built job gets its own error rather than pretending to be
// missing, and callers rely on this throwing rather than returning null.
//
// A folder or multibranch project has no lastBuild either. Some Jenkins
// answer it with a 404; others (2.580 with a multibranch project) redirect it
// to a URL that redirects again, until fetch gives up with a bare "fetch
// failed" and no status. Both cases read the item once to name it properly.
export const getLastBuild = async (
  client: JenkinsClient,
  jobName: string,
): Promise<NormalizedBuild> => {
  try {
    const raw = await withJobPath(client, jobName, (p) =>
      client.tree(`${p}/lastBuild/api/json`, BUILD_FIELDS),
    )
    return normalizeBuild(raw)
  } catch (err) {
    const noStatus = statusOf(err) === undefined && !isTimeout(err)
    if (!isNotFound(err) && !noStatus) throw err
    const found = await readItem(client, jobName).catch(() => null)
    if (found?.kind === "container") throw containerError(jobName, found.item)
    if (!isNotFound(err)) throw err
    if (found?.kind === "missing") throw Errors.jobNotFound(jobName)
    if (found?.kind === "job") throw Errors.noBuilds(jobName)
    throw err
  }
}

export const getBuild = async (
  client: JenkinsClient,
  jobName: string,
  buildNumber: number,
): Promise<NormalizedBuild> => {
  try {
    const raw = await withJobPath(client, jobName, (p) =>
      client.tree(`${p}/${buildNumber}/api/json`, BUILD_FIELDS),
    )
    return normalizeBuild(raw)
  } catch (err) {
    if (isNotFound(err))
      throw await buildNotFoundError(client, jobName, buildNumber)
    throw err
  }
}
