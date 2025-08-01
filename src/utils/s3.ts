import {
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

export interface S3Location {
  bucket: string;
  key: string;
}

export const getSignedImage = async (
  client: S3Client,
  key: string
): Promise<string> => {
  try {
    const command = new GetObjectCommand({
      Bucket: process.env.S3_APP_BUCKET,
      Key: key,
    });
    const url = await getSignedUrl(client, command, { expiresIn: 3600 });
    return url;
  } catch (error) {
    console.error("Error getting signed URL for image:", { key }, error);
    throw error;
  }
};

export const saveItemImage = async (
  client: S3Client,
  imageBase64: string,
  key: string
): Promise<S3Location> => {
  const bucketName = process.env.S3_APP_BUCKET!;
  // Remove base64 prefix if present (e.g. data:image/jpeg;base64,...)
  const base64Data = imageBase64.replace(/^data:image\/\w+;base64,/, "");
  const buffer = Buffer.from(base64Data, "base64");

  await client.send(
    new PutObjectCommand({
      Bucket: bucketName,
      Key: key,
      Body: buffer,
      ContentEncoding: "base64",
      ContentType: "image/jpeg",
      ACL: "public-read",
    })
  );

  return { bucket: bucketName, key };
};

export const getItemImages = async (
  client: S3Client,
  item: Record<string, any>,
  itemKey: string
): Promise<Record<string, any>> => {
  const images = item[itemKey];

  // Handle empty or missing value
  if (!images) return item;

  // Helper to get signed URL for a single image
  const getSignedImageUrl = async (image: S3Location) => {
    if (!image?.bucket || !image?.key) {
      console.warn("Skipping image with invalid s3location:", image);
      return null;
    }
    try {
      const url = await getSignedImage(client, image.key);
      return url;
    } catch (error) {
      console.error("Error getting signed URL for image:", image, error);
      return null;
    }
  };

  if (Array.isArray(images)) {
    const itemImages = await Promise.all(images.map(getSignedImageUrl));
    return { ...item, [itemKey]: itemImages.filter(Boolean) };
  } else {
    // single image object
    const singleImageUrl = await getSignedImageUrl(images);
    return { ...item, [itemKey]: singleImageUrl };
  }
};