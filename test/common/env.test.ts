import { describe, it, expect, beforeEach, afterEach, vi } from "vitest"
import {
  loadToolFilter,
  loadAllJenkinsInstances,
} from "../../src/common/env.js"
import { DEFAULT_TIMEOUT_MS } from "../../src/common/env.js"

describe("loadToolFilter", () => {
  afterEach(() => {
    delete process.env["MCP_JENKINS_ALLOW_TOOLS"]
    delete process.env["MCP_JENKINS_BLOCK_TOOLS"]
    delete process.env["MCP_JENKINS_READ_ONLY"]
  })

  it("leaves read-only mode off unless MCP_JENKINS_READ_ONLY is true", () => {
    expect(loadToolFilter().readOnly).toBe(false)
    process.env["MCP_JENKINS_READ_ONLY"] = "yes"
    expect(loadToolFilter().readOnly).toBe(false)
    process.env["MCP_JENKINS_READ_ONLY"] = " TRUE "
    expect(loadToolFilter().readOnly).toBe(true)
  })

  it("returns null allowlist and empty blocklist when no env vars set", () => {
    const filter = loadToolFilter()
    expect(filter.allowlist).toBeNull()
    expect(filter.blocklist).toEqual([])
  })

  it("parses MCP_JENKINS_ALLOW_TOOLS into allowlist", () => {
    process.env["MCP_JENKINS_ALLOW_TOOLS"] =
      "jenkins_list_jobs,jenkins_get_job_status"
    const filter = loadToolFilter()
    expect(filter.allowlist).toEqual([
      "jenkins_list_jobs",
      "jenkins_get_job_status",
    ])
    expect(filter.blocklist).toEqual([])
  })

  it("parses MCP_JENKINS_BLOCK_TOOLS into blocklist", () => {
    process.env["MCP_JENKINS_BLOCK_TOOLS"] =
      "jenkins_delete_job,jenkins_trigger_build"
    const filter = loadToolFilter()
    expect(filter.allowlist).toBeNull()
    expect(filter.blocklist).toEqual([
      "jenkins_delete_job",
      "jenkins_trigger_build",
    ])
  })

  it("returns both when both env vars are set — caller decides precedence", () => {
    process.env["MCP_JENKINS_ALLOW_TOOLS"] = "jenkins_list_jobs"
    process.env["MCP_JENKINS_BLOCK_TOOLS"] = "jenkins_delete_job"
    const filter = loadToolFilter()
    expect(filter.allowlist).toEqual(["jenkins_list_jobs"])
    expect(filter.blocklist).toEqual(["jenkins_delete_job"])
  })

  it("trims whitespace around tool names", () => {
    process.env["MCP_JENKINS_ALLOW_TOOLS"] =
      " jenkins_list_jobs , jenkins_get_job_status "
    const filter = loadToolFilter()
    expect(filter.allowlist).toEqual([
      "jenkins_list_jobs",
      "jenkins_get_job_status",
    ])
  })

  it("supports pipe as delimiter", () => {
    process.env["MCP_JENKINS_ALLOW_TOOLS"] =
      "jenkins_list_jobs|jenkins_get_job_status"
    const filter = loadToolFilter()
    expect(filter.allowlist).toEqual([
      "jenkins_list_jobs",
      "jenkins_get_job_status",
    ])
  })

  it("handles a single tool name", () => {
    process.env["MCP_JENKINS_ALLOW_TOOLS"] = "jenkins_list_jobs"
    const filter = loadToolFilter()
    expect(filter.allowlist).toEqual(["jenkins_list_jobs"])
  })
})

describe("loadAllJenkinsInstances — 2-tier priority", () => {
  const cleanEnv = () => {
    delete process.env["MCP_JENKINS_URL"]
    delete process.env["MCP_JENKINS_USER"]
    delete process.env["MCP_JENKINS_API_TOKEN"]
    delete process.env["MCP_JENKINS_BEARER_TOKEN"]
    delete process.env["MCP_JENKINS_ANONYMOUS"]
    delete process.env["MCP_JENKINS_INSTANCES"]
    delete process.env["JENKINS_URL"]
    delete process.env["JENKINS_USER"]
    delete process.env["JENKINS_API_TOKEN"]
  }

  beforeEach(cleanEnv)
  afterEach(cleanEnv)

  it("loads from MCP_JENKINS_* env vars", () => {
    process.env["MCP_JENKINS_URL"] = "https://jenkins.example.com"
    process.env["MCP_JENKINS_USER"] = "admin"
    process.env["MCP_JENKINS_API_TOKEN"] = "mytoken"

    const instances = loadAllJenkinsInstances({})
    const env = instances.values().next().value
    expect(env.JENKINS_URL).toBe("https://jenkins.example.com")
    expect(env.JENKINS_USER).toBe("admin")
    expect(env.JENKINS_API_TOKEN).toBe("mytoken")
  })

  it("CLI args take priority over MCP_JENKINS_* env vars", () => {
    process.env["MCP_JENKINS_URL"] = "https://from-env.example.com"
    process.env["MCP_JENKINS_USER"] = "env-user"
    process.env["MCP_JENKINS_API_TOKEN"] = "env-token"

    const instances = loadAllJenkinsInstances({
      jenkinsUrl: "https://from-cli.example.com",
      jenkinsUser: "cli-user",
      jenkinsApiToken: "cli-token",
    })
    const env = instances.values().next().value
    expect(env.JENKINS_URL).toBe("https://from-cli.example.com")
    expect(env.JENKINS_USER).toBe("cli-user")
    expect(env.JENKINS_API_TOKEN).toBe("cli-token")
  })

  it("does NOT pick up bare JENKINS_URL without MCP_ prefix", () => {
    process.env["JENKINS_URL"] = "https://bare-jenkins.example.com"
    process.env["JENKINS_USER"] = "bare-user"
    process.env["JENKINS_API_TOKEN"] = "bare-token"

    expect(() => loadAllJenkinsInstances({})).toThrow("Missing MCP_JENKINS_URL")
  })

  it("strips trailing slash from URL", () => {
    process.env["MCP_JENKINS_URL"] = "https://jenkins.example.com/"
    process.env["MCP_JENKINS_USER"] = "admin"
    process.env["MCP_JENKINS_API_TOKEN"] = "token"

    const instances = loadAllJenkinsInstances({})
    const env = instances.values().next().value
    expect(env.JENKINS_URL).toBe("https://jenkins.example.com")
  })

  it("throws when no URL is provided", () => {
    expect(() => loadAllJenkinsInstances({})).toThrow("Missing MCP_JENKINS_URL")
  })

  it("throws when URL is set but no auth is provided", () => {
    process.env["MCP_JENKINS_URL"] = "https://jenkins.example.com"

    expect(() => loadAllJenkinsInstances({})).toThrow(
      "Missing Jenkins authentication",
    )
  })

  it("accepts bearer token auth without user/api-token", () => {
    process.env["MCP_JENKINS_URL"] = "https://jenkins.example.com"
    process.env["MCP_JENKINS_BEARER_TOKEN"] = "mybearer"

    const instances = loadAllJenkinsInstances({})
    const env = instances.values().next().value
    expect(env.JENKINS_BEARER_TOKEN).toBe("mybearer")
    expect(env.JENKINS_USER).toBeUndefined()
    expect(env.JENKINS_API_TOKEN).toBeUndefined()
  })

  it("derives instance name from URL hostname", () => {
    process.env["MCP_JENKINS_URL"] = "https://pipeline.yourcompany.com"
    process.env["MCP_JENKINS_USER"] = "admin"
    process.env["MCP_JENKINS_API_TOKEN"] = "token"

    const instances = loadAllJenkinsInstances({})
    expect(instances.has("pipeline")).toBe(true)
  })

  it("supports multiple instances via comma-separated values", () => {
    process.env["MCP_JENKINS_URL"] =
      "https://pipeline.example.com,https://scheduler.example.com"
    process.env["MCP_JENKINS_USER"] = "admin,admin"
    process.env["MCP_JENKINS_API_TOKEN"] = "token1,token2"

    const instances = loadAllJenkinsInstances({})
    expect(instances.size).toBe(2)
    expect(instances.has("pipeline")).toBe(true)
    expect(instances.has("scheduler")).toBe(true)
    expect(instances.get("scheduler")!.JENKINS_API_TOKEN).toBe("token2")
  })

  it("supports custom instance names via MCP_JENKINS_INSTANCES", () => {
    process.env["MCP_JENKINS_INSTANCES"] = "ci,prod"
    process.env["MCP_JENKINS_URL"] =
      "https://jenkins.example.com/ci,https://jenkins.example.com/prod"
    process.env["MCP_JENKINS_USER"] = "admin,admin"
    process.env["MCP_JENKINS_API_TOKEN"] = "token1,token2"

    const instances = loadAllJenkinsInstances({})
    expect(instances.has("ci")).toBe(true)
    expect(instances.has("prod")).toBe(true)
  })

  it("throws when instance count mismatches URL count", () => {
    process.env["MCP_JENKINS_INSTANCES"] = "ci,prod,staging"
    process.env["MCP_JENKINS_URL"] =
      "https://pipeline.example.com,https://scheduler.example.com"
    process.env["MCP_JENKINS_USER"] = "admin"
    process.env["MCP_JENKINS_API_TOKEN"] = "token"

    expect(() => loadAllJenkinsInstances({})).toThrow("counts must match")
  })

  it("anonymous single-instance accepts no user or token", () => {
    process.env["MCP_JENKINS_URL"] = "https://jenkins.example.com"
    process.env["MCP_JENKINS_ANONYMOUS"] = "true"

    const instances = loadAllJenkinsInstances({})
    const env = instances.values().next().value
    expect(env.JENKINS_ANONYMOUS).toBe(true)
    expect(env.JENKINS_USER).toBeUndefined()
    expect(env.JENKINS_API_TOKEN).toBeUndefined()
  })

  it("multi-instance positional anonymous flags apply per-instance", () => {
    process.env["MCP_JENKINS_URL"] =
      "https://pipeline.example.com,https://scheduler.example.com"
    process.env["MCP_JENKINS_ANONYMOUS"] = "true,false"
    process.env["MCP_JENKINS_USER"] = ",admin"
    process.env["MCP_JENKINS_API_TOKEN"] = ",token2"

    const instances = loadAllJenkinsInstances({})
    expect(instances.get("pipeline")!.JENKINS_ANONYMOUS).toBe(true)
    expect(instances.get("scheduler")!.JENKINS_ANONYMOUS).toBeUndefined()
  })

  // Previous contract: a short credential list fell back to its first value
  // for every later instance, whatever host it pointed at.
  it("no longer reuses one token for instances on different servers", () => {
    process.env["MCP_JENKINS_URL"] =
      "https://pipeline.example.com,https://other.example.org"
    process.env["MCP_JENKINS_USER"] = "admin"
    process.env["MCP_JENKINS_API_TOKEN"] = "token1"

    expect(() => loadAllJenkinsInstances({})).toThrow(
      "MCP_JENKINS_USER has one value but MCP_JENKINS_URL names 2 different servers",
    )
  })

  it("never sends instance 1's bearer token to an instance configured for basic auth", () => {
    process.env["MCP_JENKINS_URL"] =
      "https://pipeline.example.com,https://other.example.org"
    process.env["MCP_JENKINS_BEARER_TOKEN"] = "bearer1"
    process.env["MCP_JENKINS_USER"] = ",admin"
    process.env["MCP_JENKINS_API_TOKEN"] = ",token2"

    expect(() => loadAllJenkinsInstances({})).toThrow(
      "MCP_JENKINS_BEARER_TOKEN has one value",
    )

    process.env["MCP_JENKINS_BEARER_TOKEN"] = "bearer1,"
    const instances = loadAllJenkinsInstances({})
    expect(instances.get("pipeline")!.JENKINS_BEARER_TOKEN).toBe("bearer1")
    expect(instances.get("other")!.JENKINS_BEARER_TOKEN).toBeUndefined()
    expect(instances.get("other")!.JENKINS_API_TOKEN).toBe("token2")
  })

  it("still shares one credential between instances on the same server", () => {
    process.env["MCP_JENKINS_INSTANCES"] = "ci,prod"
    process.env["MCP_JENKINS_URL"] =
      "https://jenkins.example.com/ci,https://jenkins.example.com/prod"
    process.env["MCP_JENKINS_USER"] = "admin"
    process.env["MCP_JENKINS_API_TOKEN"] = "token"

    const instances = loadAllJenkinsInstances({})
    expect(instances.get("prod")!.JENKINS_USER).toBe("admin")
    expect(instances.get("prod")!.JENKINS_API_TOKEN).toBe("token")
  })

  it("rejects a credential list whose length matches neither one nor the URLs", () => {
    process.env["MCP_JENKINS_URL"] =
      "https://a.example.com,https://b.example.com,https://c.example.com"
    process.env["MCP_JENKINS_BEARER_TOKEN"] = "t1,t2"

    expect(() => loadAllJenkinsInstances({})).toThrow(
      "MCP_JENKINS_BEARER_TOKEN has 2 values but MCP_JENKINS_URL has 3",
    )
  })

  it("rejects credentials embedded in the URL", () => {
    process.env["MCP_JENKINS_INSTANCES"] = "ci"
    process.env["MCP_JENKINS_URL"] = "https://admin:secret@jenkins.example.com"
    process.env["MCP_JENKINS_BEARER_TOKEN"] = "x"

    expect(() => loadAllJenkinsInstances({})).toThrow("contains credentials")
  })

  it("rejects a URL that is not http or https", () => {
    process.env["MCP_JENKINS_INSTANCES"] = "ci"
    process.env["MCP_JENKINS_URL"] = "file:///etc/passwd"
    process.env["MCP_JENKINS_BEARER_TOKEN"] = "x"

    expect(() => loadAllJenkinsInstances({})).toThrow("only https: and http:")
  })

  it("warns when credentials would travel over plain http", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {})
    try {
      process.env["MCP_JENKINS_URL"] = "http://jenkins.example.com"
      process.env["MCP_JENKINS_BEARER_TOKEN"] = "x"
      loadAllJenkinsInstances({})
      expect(spy.mock.calls.map((c) => String(c[0])).join("\n")).toContain(
        "plain http",
      )

      spy.mockClear()
      delete process.env["MCP_JENKINS_BEARER_TOKEN"]
      process.env["MCP_JENKINS_ANONYMOUS"] = "true"
      loadAllJenkinsInstances({})
      expect(spy).not.toHaveBeenCalled()
    } finally {
      spy.mockRestore()
    }
  })

  it("cliArgs.jenkinsAnonymous takes precedence over MCP_JENKINS_ANONYMOUS env var", () => {
    process.env["MCP_JENKINS_URL"] = "https://jenkins.example.com"
    process.env["MCP_JENKINS_ANONYMOUS"] = "false"

    const instances = loadAllJenkinsInstances({ jenkinsAnonymous: true })
    const env = instances.values().next().value
    expect(env.JENKINS_ANONYMOUS).toBe(true)
  })
})

describe("loadAllJenkinsInstances — request timeout", () => {
  const cleanEnv = () => {
    delete process.env["MCP_JENKINS_URL"]
    delete process.env["MCP_JENKINS_USER"]
    delete process.env["MCP_JENKINS_API_TOKEN"]
    delete process.env["MCP_JENKINS_INSTANCES"]
    delete process.env["MCP_JENKINS_TIMEOUT_MS"]
  }

  beforeEach(cleanEnv)
  afterEach(cleanEnv)

  const withCreds = () => {
    process.env["MCP_JENKINS_URL"] = "https://jenkins.example.com"
    process.env["MCP_JENKINS_USER"] = "admin"
    process.env["MCP_JENKINS_API_TOKEN"] = "mytoken"
  }

  // Pins the contract after the default moved from 10 s to 30 s: a quiet
  // install now waits 30 s, and the old deadline needs to be set explicitly.
  it("defaults to 30 s when nothing is configured", () => {
    withCreds()
    const env = loadAllJenkinsInstances({}).values().next().value
    expect(env.JENKINS_TIMEOUT_MS).toBe(DEFAULT_TIMEOUT_MS)
    expect(env.JENKINS_TIMEOUT_MS).toBe(30000)
  })

  it("keeps the old 10 s deadline for callers who set it explicitly", () => {
    withCreds()
    process.env["MCP_JENKINS_TIMEOUT_MS"] = "10000"
    const env = loadAllJenkinsInstances({}).values().next().value
    expect(env.JENKINS_TIMEOUT_MS).toBe(10000)
  })

  it("reads MCP_JENKINS_TIMEOUT_MS", () => {
    withCreds()
    process.env["MCP_JENKINS_TIMEOUT_MS"] = "45000"
    const env = loadAllJenkinsInstances({}).values().next().value
    expect(env.JENKINS_TIMEOUT_MS).toBe(45000)
  })

  it("lets --timeout-ms win over the env var", () => {
    withCreds()
    process.env["MCP_JENKINS_TIMEOUT_MS"] = "45000"
    const env = loadAllJenkinsInstances({ jenkinsTimeoutMs: "60000" })
      .values()
      .next().value
    expect(env.JENKINS_TIMEOUT_MS).toBe(60000)
  })

  it("applies one deadline to every configured instance", () => {
    process.env["MCP_JENKINS_URL"] =
      "https://one.example.com,https://two.example.com"
    process.env["MCP_JENKINS_USER"] = "admin,admin"
    process.env["MCP_JENKINS_API_TOKEN"] = "t1,t2"
    process.env["MCP_JENKINS_TIMEOUT_MS"] = "30000"
    const instances = loadAllJenkinsInstances({})
    expect([...instances.values()].map((e) => e.JENKINS_TIMEOUT_MS)).toEqual([
      30000, 30000,
    ])
  })

  it.each(["0", "-1", "abc", "1.5"])(
    "rejects %s rather than falling back silently",
    (raw) => {
      withCreds()
      process.env["MCP_JENKINS_TIMEOUT_MS"] = raw
      expect(() => loadAllJenkinsInstances({})).toThrow(/positive whole number/)
    },
  )

  it("treats an empty value as unset", () => {
    withCreds()
    process.env["MCP_JENKINS_TIMEOUT_MS"] = ""
    const env = loadAllJenkinsInstances({}).values().next().value
    expect(env.JENKINS_TIMEOUT_MS).toBe(DEFAULT_TIMEOUT_MS)
  })
})
