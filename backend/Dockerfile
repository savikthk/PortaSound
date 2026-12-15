FROM golang:1.27-alpine AS development
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY cmd ./cmd
COPY internal ./internal
COPY testdata ./testdata

FROM development AS build
RUN CGO_ENABLED=0 go build -trimpath -o /shop ./cmd/api

FROM scratch
COPY --from=build /etc/ssl/certs/ca-certificates.crt /etc/ssl/certs/
COPY --from=build /shop /shop
USER 65532:65532
EXPOSE 8080
ENTRYPOINT ["/shop"]
