import { Request, Response } from "express";
import { v4 as uuidv4, v4 } from "uuid";
import {
  DynamoDBClient,
  GetItemCommand,
  DeleteItemCommand,
} from "@aws-sdk/client-dynamodb";
import { GetCommand, PutCommand, UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { marshall, unmarshall } from "@aws-sdk/util-dynamodb";
import { Artist, MusicProject, S3Location, Track } from "../types";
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
  itemsByFilter,
  getAllItems,
  itemsByFilterMulti,
} from "../utils/dynamoDB";
import { getSignedImage, saveItemImage } from "../utils/s3";
import { S3Client } from "@aws-sdk/client-s3";

const client = new DynamoDBClient({ region: process.env.AWS_REGION_CODE });
const s3Client = new S3Client({ region: process.env.AWS_REGION_CODE });
const PROJECTS_TABLE = "Projects";
const ARTISTS_TABLE = "Artists";;

export const getProjects = asyncHandler(async (req: Request, res: Response) => {
  try {
    const { type, genre, artist, search, year } = req.query;

    let projects = await getAllItems(client, PROJECTS_TABLE);

    if (artist) {
      let artists = await itemsByFilter(
        client,
        { name: artist },
        ARTISTS_TABLE,
        "contains"
      );
      projects = projects.filter(
        (p: MusicProject) =>
          !!artists.find((a: Artist) => a.artist_id === p.artist_id)
      );
    }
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

      if (!q) {
        return res.json([]);
      }

      const projects = await getAllItems(client, PROJECTS_TABLE);
      const searchTerm = (q as string).toLowerCase();

      const results = projects.filter(
        (p: MusicProject) =>
          p.title.toLowerCase().includes(searchTerm) ||
          p.genre?.toLowerCase().includes(searchTerm)
      );

      // Get signed URLs for cover images
      const resultsWithImages = await Promise.all(
        results.map(async (project: MusicProject) => {
          if (project.cover_image) {
            return await getSignedImage(
              s3Client,
              (project.cover_image as S3Location).key
            );
          }
          return project;
        })
      );

      res.json(resultsWithImages);
    } catch (error: any) {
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
      const newProject: Omit<MusicProject, "project_id" | "created_at"> = {
        title,
        artist_id,
        genre,
        type,
        release_date,
        cover_image,
        tracks: tracks.map((track: Track) => ({
          ...track,
          track_id: v4(),
          project_id: projectId,
        })),
      };

      const project: MusicProject = {
        ...newProject,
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
