import { NextRequest, NextResponse } from "next/server";
import { COURSE_AND_CAREER_DB } from "@/lib/knowledge-base";
import {
  build12MonthActionPlan,
  computePsychometricScores,
  matchOptionsToLearner,
} from "@/lib/matching-engine";
import { runCareerSkill } from "@/lib/skills";
import { checkRateLimit, getClientIp } from "@/lib/security";
import { LearnerProfile, MatchedOption } from "@/lib/types";

interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

const MCP_TOOLS = [
  {
    name: "assess_psychometric_profile",
    description: "Compute Holland Code (RIASEC), Aptitude, and Personality scores from 1-5 ratings.",
    inputSchema: {
      type: "object",
      properties: {
        researchAndAnalysis: { type: "number" },
        creativeDesign: { type: "number" },
        helpingAndTeaching: { type: "number" },
        leadingAndPersuading: { type: "number" },
        handsOnBuilding: { type: "number" },
        organizingAndData: { type: "number" },
        quantComfort: { type: "number" },
        verbalComfort: { type: "number" },
        technicalSpatialComfort: { type: "number" },
      },
    },
  },
  {
    name: "match_courses_and_careers",
    description: "Match UG/PG courses or career transitions to a learner profile using cosine similarity and budget fit.",
    inputSchema: {
      type: "object",
      properties: {
        learnerType: { type: "string", enum: ["UG_STUDENT", "PG_STUDENT", "WORKING_PROFESSIONAL"] },
        budgetInrLakhs: { type: "number" },
        interests: { type: "array", items: { type: "string" } },
        limit: { type: "number" },
      },
    },
  },
  {
    name: "generate_12_month_roadmap",
    description: "Generate a structured Q1-Q4 12-month career/course action plan.",
    inputSchema: {
      type: "object",
      properties: {
        learnerType: { type: "string", enum: ["UG_STUDENT", "PG_STUDENT", "WORKING_PROFESSIONAL"] },
        targetOptionId: { type: "string" },
      },
    },
  },
  {
    name: "run_career_skill",
    description: "Execute a specialized Career Counsellor skill: scholarship_and_loan_matcher, skill_gap_analyzer, or exam_and_timeline_planner.",
    inputSchema: {
      type: "object",
      properties: {
        skillName: {
          type: "string",
          enum: ["scholarship_and_loan_matcher", "skill_gap_analyzer", "exam_and_timeline_planner"],
        },
        targetCourseOrRole: { type: "string" },
        budgetInrLakhs: { type: "number" },
      },
      required: ["skillName"],
    },
  },
];

export async function GET() {
  return NextResponse.json({
    protocol: "Model Context Protocol (JSON-RPC 2.0)",
    server: { name: "career-counsellor-mcp", version: "1.0.0" },
    tools: MCP_TOOLS.map((t) => t.name),
  });
}

export async function POST(req: NextRequest) {
  try {
    const rl = checkRateLimit(`mcp:${getClientIp(req.headers)}`, 60, 60_000);
    if (!rl.allowed) {
      return NextResponse.json(
        { jsonrpc: "2.0", id: null, error: { code: -32029, message: "Rate limit exceeded" } },
        { status: 429 }
      );
    }

    const body = (await req.json()) as JsonRpcRequest;
    const id = body.id ?? null;
    const method = body.method || "";
    const params = body.params || {};

    if (method === "initialize") {
      return NextResponse.json({
        jsonrpc: "2.0",
        id,
        result: {
          protocolVersion: "2024-11-05",
          serverInfo: { name: "career-counsellor-mcp", version: "1.0.0" },
          capabilities: { tools: {} },
        },
      });
    }

    if (method === "tools/list") {
      return NextResponse.json({
        jsonrpc: "2.0",
        id,
        result: { tools: MCP_TOOLS },
      });
    }

    if (method === "tools/call") {
      const toolName = String(params.name || "");
      const args = (params.arguments || {}) as Record<string, unknown>;
      let output: unknown;

      if (toolName === "assess_psychometric_profile") {
        output = computePsychometricScores(args as Record<string, number>);
      } else if (toolName === "match_courses_and_careers") {
        const profile: LearnerProfile = {
          learnerType: args.learnerType as LearnerProfile["learnerType"],
          budgetInrLakhs: typeof args.budgetInrLakhs === "number" ? args.budgetInrLakhs : undefined,
          interests: Array.isArray(args.interests) ? args.interests.map(String) : undefined,
        };
        const limit = typeof args.limit === "number" ? args.limit : 4;
        output = matchOptionsToLearner(profile, undefined, limit);
      } else if (toolName === "generate_12_month_roadmap") {
        const profile: LearnerProfile = {
          learnerType: args.learnerType as LearnerProfile["learnerType"],
        };
        const found = COURSE_AND_CAREER_DB.find((c) => c.id === args.targetOptionId);
        const target: MatchedOption | undefined = found
          ? {
              ...found,
              matchScore: 85,
              matchReasons: ["Selected target option"],
              affordabilityStatus: "Not Specified",
            }
          : matchOptionsToLearner(profile, undefined, 1)[0];
        output = build12MonthActionPlan(profile, target);
      } else if (toolName === "run_career_skill") {
        const skillName = String(args.skillName || "") as
          | "scholarship_and_loan_matcher"
          | "skill_gap_analyzer"
          | "exam_and_timeline_planner";
        output = runCareerSkill(skillName, {}, args);
      } else {
        return NextResponse.json(
          {
            jsonrpc: "2.0",
            id,
            error: { code: -32601, message: `Unknown tool: ${toolName}` },
          },
          { status: 400 }
        );
      }

      return NextResponse.json({
        jsonrpc: "2.0",
        id,
        result: {
          content: [{ type: "text", text: JSON.stringify(output, null, 2) }],
        },
      });
    }

    return NextResponse.json(
      {
        jsonrpc: "2.0",
        id,
        error: { code: -32601, message: `Method not found: ${method}` },
      },
      { status: 400 }
    );
  } catch {
    return NextResponse.json(
      {
        jsonrpc: "2.0",
        id: null,
        error: {
          code: -32603,
          message: "Internal MCP error",
        },
      },
      { status: 500 }
    );
  }
}
