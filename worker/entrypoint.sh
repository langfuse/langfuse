#!/bin/sh

# Fail closed when FIPS mode is required but the OpenSSL FIPS provider is not
# active for Node (e.g. a host without FIPS mode, or an image rebuilt on a
# non-FIPS base). This runs before the migrations below open database
# connections. The app additionally requires an enterprise license for FIPS
# mode at startup (packages/shared/src/server/ee/fips).
if [ "$LANGFUSE_REQUIRE_FIPS" = "true" ]; then
    # Opt into the FIPS crypto policy for OpenSSL (see the Dockerfile). An
    # OPENSSL_CONF set by the deployment takes precedence.
    export OPENSSL_CONF="${OPENSSL_CONF:-/etc/pki/tls/openssl-fips.cnf}"
    if ! node -e 'process.exit(require("node:crypto").getFips() === 1 ? 0 : 1)'; then
        echo "Error: LANGFUSE_REQUIRE_FIPS=true but Node's OpenSSL FIPS provider is not active (crypto.getFips() != 1). Exiting..."
        exit 1
    fi
fi

# Run cleanup script before running migrations
# Check if DATABASE_URL is not set
if [ -z "$DATABASE_URL" ]; then
    # Check if all required variables are provided
    # In aws-iam mode the URL carries no password: the app signs a token per connection.
    if [ -n "$DATABASE_HOST" ] && [ -n "$DATABASE_USERNAME" ] && [ -n "$DATABASE_NAME" ] && \
        { [ -n "$DATABASE_PASSWORD" ] || [ "$DATABASE_AUTH_MODE" = "aws-iam" ]; }; then
        # Append DATABASE_PORT only when it is explicitly set, so existing
        # deployments that embed the port in DATABASE_HOST keep working.
        db_host_with_port="${DATABASE_HOST}"
        if [ -n "$DATABASE_PORT" ]; then
            case "$DATABASE_PORT" in
                *[!0-9]*)
                    # e.g. Kubernetes service links can inject DATABASE_PORT=tcp://ip:port
                    echo "Warning: ignoring non-numeric DATABASE_PORT '${DATABASE_PORT}'"
                    ;;
                *)
                    case "${DATABASE_HOST##*\]}" in
                        *:*) echo "Info: DATABASE_HOST already contains a port; ignoring DATABASE_PORT." ;;
                        *)   db_host_with_port="${DATABASE_HOST}:${DATABASE_PORT}" ;;
                    esac
                    ;;
            esac
        fi
        # Construct DATABASE_URL from the provided variables
        db_credentials="${DATABASE_USERNAME}:${DATABASE_PASSWORD}"
        if [ "$DATABASE_AUTH_MODE" = "aws-iam" ]; then
            db_credentials="${DATABASE_USERNAME}"
        fi
        DATABASE_URL="postgresql://${db_credentials}@${db_host_with_port}/${DATABASE_NAME}"
        export DATABASE_URL
    else
        echo "Error: Required database environment variables are not set. Provide a postgres url for DATABASE_URL."
        exit 1
    fi
    if [ -n "$DATABASE_ARGS" ]; then
      # Append ARGS to DATABASE_URL
    	DATABASE_URL="${DATABASE_URL}?$DATABASE_ARGS"
    	export DATABASE_URL
    fi
fi

# Run the command passed to the docker image on start
exec "$@"
