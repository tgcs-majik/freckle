# Builds Garage from the copy of its source, for when its images are not available:
#   docker build --file setup/garage/Dockerfile --tag garage:local third_party/garage
# It has Garage's default features. The published image also has the fjall database, discovery
# through Consul and Kubernetes, OpenTelemetry, logs to journald and syslog, and the admin web page.
FROM rust:1.95.0-alpine@sha256:606fd313a0f49743ee2a7bd49a0914bab7deedb12791f3a846a34a4711db7ed2 AS build
RUN apk add --no-cache file make musl-dev protobuf-dev
WORKDIR /garage
COPY . .
# With more jobs it is slower: the threads wait for each other in the memory allocator of musl.
RUN cargo build --release --locked --jobs 8

FROM scratch
COPY --from=build /garage/target/release/garage /
CMD ["/garage", "server"]
