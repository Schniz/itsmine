# The client side of test.sh. `itsmine-toolchain` is the `toolchain` stage of the root Dockerfile.
FROM itsmine-toolchain
WORKDIR /src
COPY . .
# Fetches and compiles now, because the test networks have no route to the package hosts.
RUN blood pkg fetch && blood test packages/cdp -k "sidecar:"
