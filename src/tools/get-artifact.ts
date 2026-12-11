import { JenkinsClient } from "../lib/client.js"
import { Errors, MAX_TOOL_RESULT_BYTES, McpError } from "../common/index.js"
import { isNotFound } from "../lib/errors.js"
import { subResource404Error } from "../lib/builds.js"
import {
  checkArtifactPath,
  checkJobName,
  parseBuildNumber,
} from "../tool-input.js"

// The largest artifact whose base64 form, with its JSON envelope, still fits
// in one tool result. Past it the result guard would cut the base64 in half
// and hand back a payload that decodes to garbage, so the tool refuses.
export const MAX_ARTIFACT_BYTES =
  Math.floor((MAX_TOOL_RESULT_BYTES - 4096) / 4) * 3

export interface GetArtifactInput {
  jobName: string
  buildNumber: number
  relativePath: string
}

export const getArtifact = async (
  client: JenkinsClient,
  input: GetArtifactInput,
) => {
  // Checked here too, not only at dispatch: these values are interpolated
  // into the URL the core client calls, the artifact path unencoded.
  const jobName = checkJobName(input.jobName)
  const buildNumber = parseBuildNumber(input.buildNumber) as number
  const relativePath = checkArtifactPath(input.relativePath)
  try {
    const buf = await client.downloadArtifact(jobName, buildNumber, relativePath)
    if (buf.length > MAX_ARTIFACT_BYTES)
      throw new McpError(
        "ARTIFACT_TOO_LARGE",
        `Artifact ${relativePath} is ${buf.length} bytes; the most one tool result can carry is ${MAX_ARTIFACT_BYTES}. Download it from Jenkins directly (jenkins_list_artifacts gives its URL).`,
        413,
      )
    return {
      fileName: relativePath.split("/").pop() || relativePath,
      relativePath,
      size: buf.length,
      base64: buf.toString("base64"),
    }
  } catch (err) {
    if (isNotFound(err)) {
      const missing = await subResource404Error(client, jobName, buildNumber)
      throw missing ?? Errors.artifactNotFound(relativePath)
    }
    throw err
  }
}
