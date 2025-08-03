import { Router } from "express";
import {
  getProjects,
  getProject,
  searchProjects,
  createProject,
  getTrendingProjects, // import trending controller
} from "../controllers/musicController";
import { isAuth } from "../middleware/auth";

const router = Router();

router.get("/", getProjects);
router.post("/", isAuth, createProject);
router.get("/search", searchProjects);
router.get("/trending", getTrendingProjects);
router.get("/:projectId", getProject);

export default router;
