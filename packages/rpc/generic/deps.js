import { COMPLETED, QUEUED } from "@blossm/rpc-delivery-consts";
import request from "@blossm/request";
import { construct } from "@blossm/errors";
import operationToken from "@blossm/operation-token";
import enqueueOperation from "@blossm/enqueue-operation";
import operationUrl from "@blossm/operation-url";
import networkToken from "@blossm/network-token";
import networkUrl from "@blossm/network-url";
import hash from "@blossm/operation-hash";
import operationShortName from "@blossm/operation-short-name";
import {
  header as forwardedTokenHeader,
  networkHeader as networkTokenHeader,
} from "@blossm/forwarded-token";

export default {
  COMPLETED,
  QUEUED,

  post: request.post,
  put: request.put,
  get: request.get,
  del: request.del,
  stream: request.stream,
  jsonDecoder: request.jsonDecoder,
  constructError: construct,
  operationUrl,
  operationToken,
  enqueueOperation,
  networkUrl,
  networkToken,
  hash,
  operationShortName,
  forwardedTokenHeader,
  networkTokenHeader,
};
