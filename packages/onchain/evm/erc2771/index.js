import deps from "./deps.js";

const MAX_UINT48 = (1n << 48n) - 1n;
const MAX_UINT256 = (1n << 256n) - 1n;

const parseBoundedUint = (value, max, label) => {
  if (typeof value === "number" && !Number.isSafeInteger(value)) {
    throw deps.invalidArgument.message(`${label} must be a valid integer`);
  }
  let parsed;
  try {
    parsed = BigInt(value);
  } catch {
    throw deps.invalidArgument.message(`${label} must be a valid integer`);
  }
  if (parsed < 0n || parsed > max) {
    throw deps.invalidArgument.message(
      `${label} must be between 0 and ${max.toString()}`,
    );
  }
  return parsed;
};

const signErc2771ForwardRequest = async ({
  forwardRequestData: { from, to, value, gas, data },
  chainId,
  privateKey,
  rpcUrl,
  deadline,
  nonce: explicitNonce,
}) => {
  const forwarderAddress = deps.erc2771ForwarderContract(chainId);

  const parsedDeadline = parseBoundedUint(deadline, MAX_UINT48, "deadline");
  const parsedExplicitNonce =
    explicitNonce !== undefined
      ? parseBoundedUint(explicitNonce, MAX_UINT256, "nonce")
      : undefined;

  const request = {
    from,
    to,
    value: BigInt(value),
    gas: BigInt(gas),
    deadline: parsedDeadline,
    data,
  };
  let account;
  try {
    account = deps.privateKeyToAccount(privateKey);
  } catch {
    // Do not attach a key-parser cause that could include the secret input.
    throw deps.invalidArgument.message(
      "privateKey must be a valid secp256k1 key",
    );
  }
  if (
    typeof from !== "string" ||
    from.toLowerCase() !== account.address.toLowerCase()
  ) {
    throw deps.invalidArgument.message(
      "forwardRequestData.from must match the signing account address",
    );
  }
  const publicClient = deps.getProvider(rpcUrl);
  const forwarder = deps.getContract({
    address: forwarderAddress,
    abi: deps.trustedForwarderContractABI,
    client: publicClient,
  });
  const [, name, version, domainChainId, verifyingContract] =
    await forwarder.read.eip712Domain();
  if (domainChainId !== BigInt(chainId)) {
    throw deps.internalServer.message(
      "Forwarder domain does not match the requested chain",
    );
  }
  if (
    typeof verifyingContract !== "string" ||
    verifyingContract.toLowerCase() !== forwarderAddress.toLowerCase()
  ) {
    throw deps.internalServer.message(
      "Forwarder domain verifyingContract does not match the forwarder address",
    );
  }
  const domain = { name, version, chainId: domainChainId, verifyingContract };
  const nonce =
    parsedExplicitNonce !== undefined
      ? parsedExplicitNonce
      : await forwarder.read.nonces([account.address]);
  const types = {
    ForwardRequest: [
      { name: "from", type: "address" },
      { name: "to", type: "address" },
      { name: "value", type: "uint256" },
      { name: "gas", type: "uint256" },
      { name: "nonce", type: "uint256" },
      { name: "deadline", type: "uint48" },
      { name: "data", type: "bytes" },
    ],
  };

  const signature = await account.signTypedData({
    domain,
    types,
    primaryType: "ForwardRequest",
    message: { ...request, nonce },
  });

  return deps.encodeFunctionData({
    abi: deps.trustedForwarderContractABI,
    functionName: "execute",
    args: [{ ...request, signature }],
  });
};

export default {
  signErc2771ForwardRequest,
};
