import { query, Request, Response } from "express";
import { v4 as uuidv4, v4 } from "uuid";
import {
  DynamoDBClient,
  GetItemCommand,
  DeleteItemCommand,
  QueryCommand,
} from "@aws-sdk/client-dynamodb";
import { GetCommand, PutCommand, UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { marshall, unmarshall } from "@aws-sdk/util-dynamodb";
import {
  Artist,
  MusicProject,
  S3Location,
  Track,
  TrendingProject,
} from "../types";
import { AuthRequest } from "../middleware/auth";
import { asyncHandler } from "../middleware/asyncHandler";
import { validationErrorHandler } from "../middleware/errorMiddleware";
import {
  createProjectSchema,
  updateProjectSchema,
} from "../utils/validation/musicValidation";
import {
  createItem,
  updateItem,
  scanItems,
  getAllItems,
  scanItemsMulti,
  getItem,
} from "../utils/dynamoDB";
import { getSignedImage, saveItemImage } from "../utils/s3";
import { S3Client } from "@aws-sdk/client-s3";

const client = new DynamoDBClient({ region: process.env.AWS_REGION_CODE });
const s3Client = new S3Client({ region: process.env.AWS_REGION_CODE });
const PROJECTS_TABLE = "Projects";
const ARTISTS_TABLE = "Artists";
const TRENDING_TABLE = "TrendingProjects";

export const getProjects = asyncHandler(async (req: Request, res: Response) => {
  try {
    const { type, genre, artist, search, year } = req.query;

    let projects = await getAllItems(client, PROJECTS_TABLE);

    projects = await Promise.all(
      projects.map(async (project) => {
        const artist = await getItem<MusicProject>(client, ARTISTS_TABLE, {
          artist_id: project.artist_id,
        });

        project.artist = artist;
      })
    );
    // Apply filters
    if (type) {
      projects = projects.filter((p: MusicProject) => p.type === type);
    }
    if (genre) {
      projects = projects.filter((p: MusicProject) =>
        p.genre?.toLowerCase().includes((genre as string).toLowerCase())
      );
    }

    if (search) {
      const searchTerm = (search as string).toLowerCase();
      projects = projects.filter((p: MusicProject) =>
        p.title.toLowerCase().includes(searchTerm)
      );
    }
    if (year) {
      projects = projects.filter(
        (p: MusicProject) =>
          new Date(p.release_date).getFullYear() === parseInt(year as string)
      );
    }

    // Sort by creation date (newest first)
    projects.sort(
      (a: MusicProject, b: MusicProject) =>
        new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
    );

    // Get signed URLs for cover images
    const projectsWithImages = await Promise.all(
      projects.map(async (project: MusicProject) => {
        if (project.cover_image) {
          return await getSignedImage(
            s3Client,
            (project.cover_image as S3Location).key
          );
        }
        return project;
      })
    );

    res.json(projectsWithImages);
  } catch (error: any) {
    console.error("Get projects error:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});

export const getProject = asyncHandler(async (req: Request, res: Response) => {
  try {
    const { projectId } = req.params;

    const result = await client.send(
      new GetCommand({
        TableName: PROJECTS_TABLE,
        Key: { project_id: projectId },
      })
    );

    if (!result.Item) {
      return res.status(404).json({ error: "Project not found" });
    }

    const { Item: artist } = await client.send(
      new GetCommand({
        TableName: ARTISTS_TABLE,
        Key: { artist_id: result.Item.artist_id },
      })
    );

    // Get signed URL for cover image if it exists
    let projectWithImage = result.Item;
    if (result.Item.cover_image) {
      projectWithImage.cover_image = await getSignedImage(
        s3Client,
        result.Item.cover_image.key
      );
    }

    res.json({
      ...projectWithImage,
      artist,
    });
  } catch (error: any) {
    console.error("Get project error:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});

export const searchProjects = asyncHandler(
  async (req: Request, res: Response) => {
    try {
      const { q } = req.query;

      if (!q) return res.json([]);

      const searchTerm = (q as string).toLowerCase();

      // Filter projects where title_lower contains searchTerm
      const results = await scanItems<MusicProject>(
        client,
        { title_lower: searchTerm },
        PROJECTS_TABLE,
        "contains"
      );

      // Enhance projects with signed images and artist info
      const enhancedResults = await Promise.all(
        (results ?? []).map(async (project) => {
          let cover_image = project.cover_image;
          let artist: Artist;

          if (cover_image) {
            project.cover_image = await getSignedImage(
              s3Client,
              (cover_image as S3Location).key
            );
          }

          if (project.artist_id) {
            artist = (await getItem<Artist>(client, ARTISTS_TABLE, {
              artist_id: project.artist_id,
            })) as Artist;

            artist.image = await getSignedImage(
              s3Client,
              (artist.image as S3Location).key
            );
            (project as MusicProject & { artist: Artist }).artist = artist;
          }

          return {
            ...project,
          };
        })
      );

      res.json(enhancedResults);
    } catch (error) {
      console.error("Search projects error:", error);
      res.status(500).json({ error: "Internal server error" });
    }
  }
);

export const createProject = asyncHandler(
  async (req: AuthRequest, res: Response) => {
    try {
      const { error, value } = createProjectSchema.validate(req.body);
      if (error) throw validationErrorHandler(error);

      const {
        title,
        artist_id,
        genre,
        type,
        release_date,
        cover_image,
        tracks,
      } = value.data;

      const projectId = v4();

      const project: MusicProject = {
        title,
        title_lower: title.toLowerCase(),
        artist_id,
        genre,
        type,
        release_date,
        tracks: tracks.map((track: Track) => ({
          ...track,
          track_id: v4(),
          project_id: projectId,
        })),
        project_id: projectId,
        cover_image: await saveItemImage(
          s3Client,
          cover_image,
          `projects/${artist_id}/${projectId}/cover_image.jpg`
        ),
        created_at: new Date().toISOString(),
      };

      await createItem(client, project, PROJECTS_TABLE, "project_id");

      res.status(201).json({
        ...project,
        cover_image: await getSignedImage(
          s3Client,
          (project.cover_image as S3Location)?.key || ""
        ),
      });
    } catch (error: any) {
      console.error("Create project error:", error);
      res.status(500).json({ error: "Internal server error" });
    }
  }
);

export const getTrendingProjects = asyncHandler(
  async (req: Request, res: Response) => {
    try {
      // Query latest 'last_computed' items for partition key 'trending'
      const queryParams = {
        TableName: TRENDING_TABLE,
        KeyConditionExpression: "PK = :pk",
        ExpressionAttributeValues: {
          ":pk": { S: "trending" },
        },
        ScanIndexForward: false, // Descending order, latest first
        Limit: 100, // Top 100 trending projects
      };

      const data = await client.send(new QueryCommand(queryParams));

      if (!data.Items || data.Items.length === 0) {
        return res.json([]);
      }

      const trendingProjects = data.Items.map((item) => unmarshall(item));

      const sorted = trendingProjects.sort((a, b) => a.rank - b.rank);

      const enhanced: (TrendingProject & { project: MusicProject })[] =
        await Promise.all(
          sorted.map(async (t: any) => {
            const project: MusicProject = t.cached_project_data;

            project.cover_image = project.cover_image
              ? await getSignedImage(
                  s3Client,
                  (project.cover_image as S3Location).key
                )
              : undefined;

            return {
              trending_score: t.trending_score,
              rank: t.rank,
              last_computed: t.last_computed,
              review_count: t.review_count ?? 0,
              avg_rating: t.avg_rating ?? 0,
              project,
            };
          })
        );

      res.json(enhanced);
    } catch (error: any) {
      console.error("Get trending projects error:", error);
      res.status(500).json({ error: "Internal server error" });
    }
  }
);
