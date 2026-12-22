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

# Check whether a database URL's credentials contain characters that typically
# need percent-encoding for Prisma (@ : / % # ?).  Best-effort heuristic —
# strips the scheme, extracts the authority (user:pass@host) before the first
# slash, and checks for common offenders.  Strips %XX sequences first so
# partially-encoded values are caught.
check_unencoded_credentials() {
    _url="$1"
    _no_scheme="${_url#*://}"
    # Extract authority (before first /) so @/# in path or query params
    # don't confuse credential parsing.
    _authority="${_no_scheme%%/*}"
    case "$_authority" in
        *@*)
            _host_part="${_authority##*@}"
            _creds="${_authority%@"$_host_part"}"
            _user="${_creds%%:*}"
            _pass="${_creds#*:}"
            _found=""
            for _val in "$_user" "$_pass"; do
                # Strip valid percent-encoded sequences before checking so
                # partially-encoded values like p%40ss@word are still caught.
                _stripped=$(printf '%s' "$_val" | sed 's/%[0-9A-Fa-f][0-9A-Fa-f]//g')
                case "$_stripped" in
                    *@*|*:*|*/*|*%*|*'#'*|*'?'*) _found="true" ;;
                esac
            done
            if [ "$_found" = "true" ]; then
                echo "HINT: Your DATABASE_URL / DIRECT_URL credentials appear to contain special characters (@, :, /, %, #, ?) that are not URL-encoded."
                echo "  Prisma requires these to be percent-encoded, otherwise you will see P1013 errors."
                echo "  Example: p@ssword → p%40ssword"
                echo "  Reference: https://www.prisma.io/docs/orm/reference/connection-urls#special-characters"
            fi
            ;;
    esac
}

# Check whether the ClickHouse migration password contains characters that
# would break the query-string interpolation used in the migration script
# (& = # ? % + @ space). Strips %XX sequences first so partially-encoded values
# are caught. The second argument names the variable in the hint.
check_clickhouse_password() {
    _pass="$1"
    _name="$2"
    if [ -z "$_pass" ]; then
        return
    fi
    # Strip valid percent-encoded sequences before checking so
    # partially-encoded values are still caught.
    _stripped=$(printf '%s' "$_pass" | sed 's/%[0-9A-Fa-f][0-9A-Fa-f]//g')
    case "$_stripped" in
        *'&'*|*'='*|*'#'*|*'?'*|*'%'*|*'+'*|*'@'*|*' '*)
            echo "HINT: Your ${_name} contains special characters (&, =, #, ?, %, +, @, space) that may break the migration URL."
            echo "  These characters need to be percent-encoded when passed as query parameters."
            echo "  Example: p@ss&word → p%40ss%26word"
            ;;
    esac
}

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

# Check if CLICKHOUSE_URL is not set
if [ -z "$CLICKHOUSE_URL" ]; then
    echo "Error: CLICKHOUSE_URL is not configured. Migrating from V2? Check out migration guide: https://langfuse.com/self-hosting/upgrade-guides/upgrade-v2-to-v3"
    exit 1
fi

# Set DIRECT_URL to the value of DATABASE_URL if it is not set, required for migrations.
# In aws-iam mode the Prisma CLI needs the password in the URL, so sign an RDS
# IAM token for it; it stays valid for the 15 minutes the migrations may take
# to log in.
if [ -z "$DIRECT_URL" ]; then
    if [ "$DATABASE_AUTH_MODE" = "aws-iam" ] && [ "$LANGFUSE_AUTO_POSTGRES_MIGRATION_DISABLED" != "true" ]; then
        if ! DIRECT_URL="$(node ./packages/shared/scripts/rds-iam-url.mjs "$DATABASE_URL")"; then
            echo "Error: could not create an RDS IAM authentication token for migrations. Check AWS credentials and AWS_REGION. Exiting..."
            exit 1
        fi
        export DIRECT_URL
        rds_ca_file="$(node -p 'new URL(process.argv[1]).searchParams.get("sslcert") ?? ""' "$DATABASE_URL")"
    else
        export DIRECT_URL="${DATABASE_URL}"
    fi
fi

# Prisma reads only the first certificate of sslcert, and the RDS CA bundle has
# one per region and key type. OpenSSL reads the whole file from SSL_CERT_FILE.
# Set for the Prisma CLI only, since it replaces the system's trusted CAs.
run_prisma() {
    if [ -n "$rds_ca_file" ]; then
        SSL_CERT_FILE="$rds_ca_file" prisma "$@"
    else
        prisma "$@"
    fi
}

# Always execute the postgres migration, except when disabled.
if [ "$LANGFUSE_AUTO_POSTGRES_MIGRATION_DISABLED" != "true" ]; then
    run_prisma db execute --schema=./packages/shared/prisma/schema.prisma --file "./packages/shared/scripts/cleanup.sql"

    # Apply migrations
    run_prisma migrate deploy --schema=./packages/shared/prisma/schema.prisma
fi
status=$?

# If migration fails (returns non-zero exit status), exit script with that status
if [ $status -ne 0 ]; then
    echo "Applying database migrations failed. Common causes:"
    echo "  1. The database is unavailable or unreachable."
    if [ "$DATABASE_AUTH_MODE" = "aws-iam" ]; then
        echo "  2. The database user lacks the rds_iam role, or the IAM policy does not allow rds-db:connect."
        echo "  3. The server certificate is not trusted. Set sslcert in DATABASE_URL to the RDS CA bundle."
    else
        echo "  2. DATABASE_URL / DIRECT_URL credentials contain special characters that are not URL-encoded."
        check_unencoded_credentials "$DIRECT_URL"
    fi
    echo "Exiting..."
    exit $status
fi

# Execute the Clickhouse migration, except when disabled.
if [ "$LANGFUSE_AUTO_CLICKHOUSE_MIGRATION_DISABLED" != "true" ]; then
    # Apply Clickhouse migrations
    cd ./packages/shared
    sh ./clickhouse/scripts/up.sh
    status=$?
    cd ../../
fi

# If migration fails (returns non-zero exit status), exit script with that status
if [ $status -ne 0 ]; then
    echo "Applying clickhouse migrations failed. Common causes:"
    echo "  1. The database is unavailable or unreachable."
    if [ "$CLICKHOUSE_AUTH_MODE" = "jwt" ] && [ -z "$CLICKHOUSE_MIGRATION_USER" ]; then
        echo "  2. ClickHouse rejected the access token, or the CLICKHOUSE_JWT_* token source is misconfigured."
        echo "  3. The server certificate is not trusted. For a private CA, point SSL_CERT_FILE at its bundle."
    elif [ -n "$CLICKHOUSE_MIGRATION_USER" ]; then
        echo "  2. CLICKHOUSE_MIGRATION_PASSWORD contains special characters that are not URL-encoded."
        check_clickhouse_password "$CLICKHOUSE_MIGRATION_PASSWORD" "CLICKHOUSE_MIGRATION_PASSWORD"
    else
        echo "  2. CLICKHOUSE_PASSWORD contains special characters that are not URL-encoded."
        check_clickhouse_password "$CLICKHOUSE_PASSWORD" "CLICKHOUSE_PASSWORD"
    fi
    echo "Exiting..."
    exit $status
fi

# Run the command passed to the docker image on start
exec "$@"
