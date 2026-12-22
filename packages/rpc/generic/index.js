import logger from "@blossm/logger";

import deps from "./deps.js";

const formatResponse = (data) => {
  try {
    const formattedResponse = JSON.parse(data);
    return formattedResponse;
  } catch (e) {
    return data;
  }
};

const common = ({
  method,
  dataParam,
  region,
  operationNameComponents,
  id,
  data,
  raw,
  onDataFn,
}) => {
  return {
    in: ({ context, network, host = process.env.HOST }) => {
      return {
        with: async ({
          path,
          internalTokenFn,
          externalTokenFn,
          vouchTokenFn,
          currentToken,
          claims,
          enqueueFn,
          includeDelivery = false,
          timeout,
          signal,
        } = {}) => {
          const internal = host == process.env.HOST;

          let token, type, url, vouch;

          if (internal) {
            const hash = deps.hash(...operationNameComponents);

            const { token: _token, type: _type } =
              (await deps.operationToken({
                tokenFn: internalTokenFn,
                operationNameComponents,
                hash,
              })) || {};
            token = _token;
            type = _type;

            url = deps.operationUrl({
              protocol: process.env.NODE_ENV == "local" ? "http" : "https",
              host:
                process.env.NODE_ENV == "local"
                  ? `${hash}.${host}`
                  : `${region}-${deps.operationShortName(operationNameComponents)}-${hash}-${process.env.GCP_COMPUTE_URL_ID}.${region}.run.app`,
              ...(path && { path }),
              ...(id && { id }),
            });
          } else {
            const { token: _token, type: _type } = await deps.networkToken({
              tokenFn: externalTokenFn,
              network,
            });

            token = _token;
            type = _type;

            // This network's own token for the other one, sent beside a
            // user's so the other network can tell this one stands behind
            // the request.
            vouch =
              vouchTokenFn && ((await vouchTokenFn({ network })) || {}).token;
            if (vouch == token) vouch = undefined;

            url = deps.networkUrl({
              host,
              ...(path && { path }),
              ...(id && { id }),
            });
          }

          // A query string ends up in request logs, so the caller's token
          // never goes in one. It travels as a header instead.
          const tokenInHeader =
            internal && currentToken && dataParam == "query";

          const requestData = {
            ...(data && { ...data }),
            ...(internal && {
              ...(context && { context }),
              ...(claims && { claims }),
              ...(currentToken && !tokenInHeader && { token: currentToken }),
            }),
          };

          const shouldEnqueue = enqueueFn && method != deps.get;
          const enqueued = shouldEnqueue && process.env.NODE_ENV != "local";

          const response = enqueued
            ? await deps.enqueueOperation({
                enqueueFn,
                url,
                data: requestData,
                method:
                  method == deps.post
                    ? "post"
                    : method == deps.put
                      ? "put"
                      : method == deps.del
                        ? "del"
                        : null,
              })
            : await method(url, {
                [dataParam]: requestData,
                ...((token || tokenInHeader) && {
                  headers: {
                    ...(token && { authorization: `${type} ${token}` }),
                    ...(vouch && { [deps.networkTokenHeader]: vouch }),
                    ...(tokenInHeader && {
                      [deps.forwardedTokenHeader]: currentToken,
                    }),
                  },
                }),
                ...(onDataFn && { onDataFn }),
                ...(timeout !== undefined && { timeout }),
                ...(signal && { signal }),
              });

          if (response?.statusCode >= 300) {
            logger.info("response errored: ", {
              statusCode: response.statusCode,
              operationNameComponents,
              region,
              ...(network && { network }),
            });
            const parsedBody = formatResponse(response.body);
            throw deps.constructError({
              statusCode: response.statusCode,
              message: (parsedBody && parsedBody.message) || "Not specified",
              ...(parsedBody && parsedBody.info && { info: parsedBody.info }),
              ...(parsedBody && parsedBody.code && { code: parsedBody.code }),
            });
          }

          if (includeDelivery && enqueued) return { delivery: deps.QUEUED };

          //Stream doesn't have a reponse.
          if (!response) return;

          //If the enqueuing was skipped because of local env, dont return.
          return !includeDelivery &&
            shouldEnqueue &&
            process.env.NODE_ENV == "local"
            ? {}
            : {
                ...(response.body && {
                  body: raw ? response.body : formatResponse(response.body),
                }),
                ...(response.headers && {
                  headers: formatResponse(response.headers),
                }),
                statusCode: response.statusCode,
                ...(includeDelivery && { delivery: deps.COMPLETED }),
              };
        },
      };
    },
  };
};

export default ({ region, operationNameComponents }) => ({
  post: (data) =>
    common({
      method: deps.post,
      dataParam: "body",
      region,
      operationNameComponents,
      data,
    }),
  put: (id, data) =>
    common({
      method: deps.put,
      dataParam: "body",
      region,
      operationNameComponents,
      id,
      data,
    }),
  del: (id, data) =>
    common({
      method: deps.del,
      dataParam: "query",
      region,
      operationNameComponents,
      id,
      data,
    }),
  get: ({ id, ...query } = {}, { raw } = {}) => {
    return common({
      method: deps.get,
      dataParam: "query",
      region,
      operationNameComponents,
      id,
      data: query,
      raw,
    });
  },
  stream: (
    fn,
    { id, ...query } = {},
    { raw, onResponseFn, signal, timeout } = {},
  ) => {
    return common({
      method: async (url, data) => {
        const decoder = raw ? null : deps.jsonDecoder();
        const response = await deps.stream(
          url,
          async (data) => {
            if (raw) return await fn(data);
            for (const value of decoder.write(data)) await fn(value);
          },
          {
            ...data,
            ...(onResponseFn && { onResponseFn }),
            ...(signal && { signal }),
            ...(timeout !== undefined && { timeout }),
          },
        );
        if (decoder) for (const value of decoder.end()) await fn(value);
        return response;
      },
      dataParam: "query",
      region,
      operationNameComponents,
      id,
      data: query,
    });
  },
  streamPost: (fn, data = {}, { raw, onResponseFn, signal, timeout } = {}) => {
    return common({
      method: async (url, reqOptions) => {
        const decoder = raw ? null : deps.jsonDecoder();
        const response = await deps.stream(
          url,
          async (chunk) => {
            if (raw) return await fn(chunk);
            for (const value of decoder.write(chunk)) await fn(value);
          },
          {
            method: "POST",
            ...reqOptions,
            ...(onResponseFn && { onResponseFn }),
            ...(signal && { signal }),
            ...(timeout !== undefined && { timeout }),
          },
        );
        if (decoder) for (const value of decoder.end()) await fn(value);
        return response;
      },
      dataParam: "body",
      region,
      operationNameComponents,
      data,
    });
  },
});
