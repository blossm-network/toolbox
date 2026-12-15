Opens a connection to get a token to another node.

A token is cached under the pair of this network (`process.env.NETWORK`) and
the network it is for, for a week after its last use. Its own signed
expiration is still enforced on every use.
