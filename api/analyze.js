
import dotenv from "dotenv";
import path from "path";
import { fileURLToPath } from "url";
import { GoogleGenAI } from "@google/genai";

// Load environment variables
const currentFile = fileURLToPath(import.meta.url);
const currentDir = path.dirname(currentFile);
const projectRoot = path.resolve(currentDir, "..");

dotenv.config({
    path: path.join(projectRoot, ".env.local"),
    override: true
});

const apiKey = process.env.GEMINI_API_KEY?.trim();

// Initialize Gemini
const ai = apiKey
    ? new GoogleGenAI({ apiKey })
    : null;

// JSON response schema
const responseSchema = {
    type: "object",
    properties: {
        matchScore: {
            type: "number"
        },
        summary: {
            type: "string"
        },
        strengths: {
            type: "array",
            items: { type: "string" }
        },
        missingSkills: {
            type: "array",
            items: { type: "string" }
        },
        improvements: {
            type: "array",
            items: { type: "string" }
        },
        roadmap: {
            type: "array",
            items: {
                type: "object",
                properties: {
                    week: { type: "string" },
                    task: { type: "string" }
                },
                required: ["week", "task"]
            }
        }
    },
    required: [
        "matchScore",
        "summary",
        "strengths",
        "missingSkills",
        "improvements",
        "roadmap"
    ]
};

export default async function handler(req, res) {

    // Only POST requests
    if (req.method !== "POST") {
        return res.status(405).json({
            success: false,
            error: "Only POST requests are allowed."
        });
    }

    try {

        // Check API key
        if (!apiKey || !ai) {
            return res.status(500).json({
                success: false,
                error: "Gemini API key is missing. Check .env.local."
            });
        }

        // Get frontend input
        const { resume, jobDescription } = req.body || {};

        if (
            typeof resume !== "string" ||
            typeof jobDescription !== "string" ||
            !resume.trim() ||
            !jobDescription.trim()
        ) {
            return res.status(400).json({
                success: false,
                error: "Please enter both resume and job description."
            });
        }

        // Create prompt
        const prompt = `
You are an expert ATS resume analyzer and career coach.

Compare the candidate's resume with the job description.

Calculate a realistic resume match score between 0 and 100.

Analyze:
1. Relevant technical skills.
2. Education and qualifications.
3. Projects and experience.
4. Missing skills and keywords.
5. Improvements needed for the role.

Create a practical four-week learning roadmap.

Return accurate JSON matching the requested schema.
Do not include markdown or explanations outside JSON.

RESUME:
${resume}

JOB DESCRIPTION:
${jobDescription}
`;

        console.log("Starting Gemini ATS analysis...");

        // Call Gemini Interactions API through official SDK
        const interaction = await ai.interactions.create({
            model: "gemini-3.5-flash-lite",
            input: prompt,
            store: false,
            response_format: [
                {
                    type: "text",
                    mime_type: "application/json",
                    schema: responseSchema
                }
            ]
        });

        // Extract generated text
        let generatedText = interaction.output_text;

        // Fallback: extract from model_output steps
        if (!generatedText && Array.isArray(interaction.steps)) {

            const outputSteps = interaction.steps.filter(
                step => step.type === "model_output"
            );

            generatedText = outputSteps
                .flatMap(step => step.content || [])
                .filter(item => item.type === "text")
                .map(item => item.text)
                .join("\n");
        }

        if (!generatedText) {
            console.error("Gemini returned no text.");

            return res.status(502).json({
                success: false,
                error: "Gemini did not return analysis text."
            });
        }

        // Clean generated response
        const cleanedText = generatedText
            .replace(/```json/gi, "")
            .replace(/```/g, "")
            .trim();

        // Parse JSON
        let analysis;

        try {
            analysis = JSON.parse(cleanedText);
        } catch (error) {

            console.error(
                "Gemini JSON parsing failed:",
                cleanedText.slice(0, 1500)
            );

            return res.status(502).json({
                success: false,
                error: "Gemini returned invalid analysis JSON."
            });
        }

        // Validate score
        const score = Number(analysis.matchScore);

        if (
            !Number.isFinite(score) ||
            score < 0 ||
            score > 100
        ) {
            console.error(
                "Invalid ATS score:",
                analysis.matchScore
            );

            return res.status(502).json({
                success: false,
                error: "Gemini returned an invalid ATS score."
            });
        }

        // Validate and normalize arrays
        const strengths = Array.isArray(analysis.strengths)
            ? analysis.strengths : [];

        const missingSkills = Array.isArray(analysis.missingSkills)
            ? analysis.missingSkills : [];

        const improvements = Array.isArray(analysis.improvements)
            ? analysis.improvements : [];

        const roadmap = Array.isArray(analysis.roadmap)
            ? analysis.roadmap : [];

        // Final response to index.html
        const finalResult = {
            success: true,
            matchScore: score,
            summary: analysis.summary || "Analysis completed.",
            strengths,
            missingSkills,
            improvements,
            roadmap
        };

        console.log("ATS analysis completed:", score);

        return res.status(200).json(finalResult);

    } catch (error) {

        console.error("Gemini API error:", error);

        return res.status(500).json({
            success: false,
            error: error.message || "Something went wrong during analysis."
        });
    }
}
