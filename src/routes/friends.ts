import { Router } from "express";
import { getFriendsDiaryEntries } from "../controllers/friendsController";

const router = Router();

// Review likes
router.get("/friends/diary", getFriendsDiaryEntries);

export default router;
