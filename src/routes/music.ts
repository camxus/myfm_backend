import { Router } from "express";
import {
  getProjects,
  getProject,
  searchProjects,
  createProject,
} from "../controllers/musicController";
import { isAuth } from "../middleware/auth";

const router = Router();

router.get("/", getProjects);
router.post("/", createProject);
router.get("/search", searchProjects);
router.get("/:projectId", getProject);

export default router;
