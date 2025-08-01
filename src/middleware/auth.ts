import { Request, Response, NextFunction } from "express";
import jwt, { JwtPayload } from "jsonwebtoken";
import jwksClient from "jwks-rsa";

const AWS_REGION_CODE = process.env.AWS_REGION_CODE || "eu-west-1";
const COGNITO_USER_POOL_ID = process.env.COGNITO_USER_POOL_ID || "";
const CLIENT_ID = process.env.COGNITO_CLIENT_ID || "";

const jwksUri = `https://cognito-idp.${AWS_REGION_CODE}.amazonaws.com/${COGNITO_USER_POOL_ID}/.well-known/jwks.json`;

const client = jwksClient({
  jwksUri,
  cache: true,
  rateLimit: true,
  jwksRequestsPerMinute: 10,
});

function getKey(header: jwt.JwtHeader, callback: jwt.SigningKeyCallback) {
  if (!header.kid) {
    return callback(new Error("No KID in token header"));
  }
  client.getSigningKey(header.kid, function (err, key) {
    if (err) {
      return callback(err);
    }
    const signingKey = key?.getPublicKey();
    callback(null, signingKey);
  });
}

export interface AuthRequest extends Request {
  user?: {
    sub: string;
    email: string;
    username?: string;
  };
}

export const isAuth = (req: AuthRequest, res: Response, next: NextFunction) => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return res
      .status(401)
      .json({ message: "Authorization header missing or malformed" });
  }

  const token = authHeader.slice(7);

  jwt.verify(
    token,
    getKey,
    {
      algorithms: ["RS256"],
      issuer: `https://cognito-idp.${AWS_REGION_CODE}.amazonaws.com/${COGNITO_USER_POOL_ID}`,
    },
    (err, decoded: any) => {
      if (err) {
        console.error("JWT verification error:", err);
        return res.status(401).json({ message: "Unauthorized" });
      }
      if (decoded.client_id !== CLIENT_ID) {
        console.error("JWT client_id invalid:", decoded.client_id);
        return res.status(401).json({ message: "Unauthorized" });
      }
      req.user = decoded;
      next();
    }
  );
};