import { Router } from "express";
import notificaitons from "../controllers/notificationsController";

const router = Router();

router
  .route("/")
  .get(notificaitons.getNotifications)
  .post(notificaitons.createNotification);

router
  .route("/:notificationId")
  .get(notificaitons.getNotification)
  .put(notificaitons.updateNotification)
  .delete(notificaitons.deleteNotification);

export default router;
