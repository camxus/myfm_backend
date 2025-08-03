import {
  DynamoDBClient,
  GetItemCommand,
  PutItemCommand,
  QueryCommand,
  QueryCommandInput,
  ScanCommand,
  ScanCommandInput,
  UpdateItemCommand,
  UpdateItemCommandInput,
} from "@aws-sdk/client-dynamodb";
import { marshall, unmarshall } from "@aws-sdk/util-dynamodb";

export const createItem = async (
  client: DynamoDBClient,
  params: any,
  tableName: string,
  key: string
) => {
  const p = {
    TableName: tableName,
    Item: marshall(params),
    ConditionExpression: `attribute_not_exists(${key})`, // to fail if already exists
  };

  try {
    const results = await client.send(new PutItemCommand(p));
    if (results.$metadata.httpStatusCode === 200) {
      return params; // no attributes returned on PutItemCommand success
    }
  } catch (err) {
    console.error(err);
    throw err;
  }
};

export const updateItem = async (
  client: DynamoDBClient,
  params: any,
  tableName: string,
  key: string
) => {
  // Construct the UpdateItemCommandInput
  const expressions: Pick<
    UpdateItemCommandInput,
    "ExpressionAttributeNames" | "ExpressionAttributeValues"
  > = {
    ExpressionAttributeValues: {},
    ExpressionAttributeNames: {},
  };

  const entries = Object.entries(params).filter(([k]) => k !== key);

  entries.forEach(([k, v]: [string, any]) => {
    expressions.ExpressionAttributeValues![`:${k}`] = v;
    expressions.ExpressionAttributeNames![`#${k}`] = k;
  });

  const p: UpdateItemCommandInput = {
    TableName: tableName,
    Key: marshall({ [`${key}`]: params[`${key}`] }),
    UpdateExpression: `SET ${entries.map(([k]) => `#${k} = :${k}`).join(", ")}`,
    ExpressionAttributeNames: expressions.ExpressionAttributeNames,
    ExpressionAttributeValues: marshall(expressions.ExpressionAttributeValues),
    ConditionExpression: `attribute_exists(${key})`,
    ReturnValues: "ALL_NEW",
  };

  try {
    const results = await client.send(new UpdateItemCommand(p));
    if (results.$metadata.httpStatusCode === 200) {
      return unmarshall(results.Attributes!);
    }
  } catch (err) {
    console.error(err);
    throw err;
  }
};

export const getItem = async <T>(
  client: DynamoDBClient,
  TableName: string,
  key: Record<string, any>
) => {
  const command = new GetItemCommand({
    TableName,
    Key: marshall(key),
  });

  try {
    const result = await client.send(command);
    if (result.Item) {
      return unmarshall(result.Item) as T;
    }
    return null;
  } catch (err) {
    console.error("DynamoDB GetItem error:", err);
    throw err;
  }
};

export const scanItems = async <T>(
  client: DynamoDBClient,
  params: any,
  TableName: string,
  condition: "equals" | "contains"
) => {
  const expression: any = {};
  const keys = Object.keys(params);
  Object.entries(params).map(([k, v]) => {
    expression[`:${k}`] = v;
  });

  const p: ScanCommandInput = {
    TableName,
    ExpressionAttributeValues: marshall(expression),
  };
  switch (condition) {
    case "equals":
      p.FilterExpression = keys.map((k) => `${k} = :${k}`).join(" AND ");
      break;
    case "contains":
      p.FilterExpression = keys
        .map((k) => `contains(${k}, :${k})`)
        .join(" AND ");
      break;

    default:
      throw new Error("MISSING CONDITION");
  }

  try {
    const results = await client.send(new ScanCommand(p));
    if (results.$metadata.httpStatusCode === 200) {
      const items: any = [];
      results.Items?.forEach((item) => {
        items.push(unmarshall(item))
      });
      return items as T[];
    }
    return []
  } catch (err) {
    console.error(err);
    throw err;
  }
};

export const scanItemsMulti = async (
  client: DynamoDBClient,
  params: Record<string, string[] | string>,
  TableName: string
) => {
  const expressionValues: Record<string, any> = {};
  const filterParts: string[] = [];
  let index = 0;

  for (const [field, value] of Object.entries(params)) {
    if (Array.isArray(value)) {
      const orConditions: string[] = [];

      value.forEach((val) => {
        const key = `:${field}_${index}`;
        expressionValues[key] = val;
        orConditions.push(`${field} = ${key}`);
        index++;
      });

      filterParts.push(`(${orConditions.join(" OR ")})`);
    } else {
      const key = `:${field}`;
      expressionValues[key] = value;
      filterParts.push(`${field} = ${key}`);
    }
  }

  const scanParams: ScanCommandInput = {
    TableName,
    FilterExpression: filterParts.join(" AND "),
    ExpressionAttributeValues: marshall(expressionValues),
  };

  try {
    const results = await client.send(new ScanCommand(scanParams));
    if (results.$metadata.httpStatusCode === 200) {
      const items: any[] = [];
      results.Items?.forEach((item) => {
        items.push(unmarshall(item));
      });
      return items;
    }
    return [];
  } catch (err) {
    console.error("DynamoDB Scan error:", err);
    throw err;
  }
};

export const queryItems = async <T>(
  client: DynamoDBClient,
  TableName: string,
  kayValue: Record<string, string>
) => {
  const [[k, pk]] = Object.entries(kayValue);

  const p: QueryCommandInput = {
    TableName,
    KeyConditionExpression: `${k} = :${k}`,
    ExpressionAttributeValues: marshall({ [`:${k}`]: pk }),
  };

  try {
    const results = await client.send(new QueryCommand(p));

    return results.Items?.map((item) => unmarshall(item) as T) || [];
  } catch (err) {
    console.error(err);
    throw err;
  }
};

export const getAllItems = async (
  client: DynamoDBClient,
  TableName: string
) => {
  const p: ScanCommandInput = {
    TableName,
  };

  try {
    const results = await client.send(new ScanCommand(p));
    if (results.$metadata.httpStatusCode === 200) {
      const items: any[] = [];
      results.Items?.forEach((item) => {
        items.push(unmarshall(item));
      });
      return items;
    }
    return [];
  } catch (err) {
    console.error("DynamoDB Scan error:", err);
    throw err;
  }
};

export const batchWriteItems = async (
  client: DynamoDBClient,
  items: any[],
  tableName: string,
  key: string
) => {
  const { BatchWriteCommand } = await import("@aws-sdk/lib-dynamodb");

  const batches = [];
  for (let i = 0; i < items.length; i += 25) {
    const batch = items.slice(i, i + 25).map((item) => ({
      PutRequest: { Item: item },
    }));
    batches.push(batch);
  }

  for (const batch of batches) {
    const command = new BatchWriteCommand({
      RequestItems: {
        [tableName]: batch,
      },
    });
    await client.send(command);
  }
};
