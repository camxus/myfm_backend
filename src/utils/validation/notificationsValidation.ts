import Joi from "joi";

export const notificationSchema = Joi.object({
  user_id: Joi.string().uuid().required(),
  notification_type: Joi.string().required(), // could validate known types here if needed
  title: Joi.string().required(),
  action_url: Joi.string().uri().optional().allow(""),
  expo_action_uri: Joi.string().optional().allow(""),
  message: Joi.string().required(),
  is_read: Joi.boolean().default(false),
  updated_at: Joi.date().iso().optional(), // optional since created_at is added in controller
});

export const updateNotificationSchema = Joi.object({
  user_id: Joi.string().uuid().optional(),
  notification_type: Joi.string().optional(),
  title: Joi.string().optional(),
  action_url: Joi.string().uri().optional().allow(""),
  expo_action_uri: Joi.string().optional().allow(""),
  message: Joi.string().optional(),
  is_read: Joi.boolean().optional(),
  updated_at: Joi.date()
    .iso()
    .default(() => new Date().toISOString()),
});
