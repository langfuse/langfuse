use std::{net::TcpListener, process::Command};

#[test]
fn invalid_configuration_exits_without_disclosing_the_value() {
    // Occupy the listener so an ignored setting cannot leave a child server running.
    #[expect(
        clippy::disallowed_methods,
        reason = "synchronous test has no Tokio runtime"
    )]
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    for name in [
        "LANGFUSE_AI_GATEWAY_AUTO_INCREMENT_LISTEN_PORT",
        "LANGFUSE_AI_GATEWAY_CONNECTION_DRAIN_TIMEOUT_SECONDS",
        "LANGFUSE_AI_GATEWAY_SHUTDOWN_TIMEOUT_SECONDS",
        "LANGFUSE_AI_GATEWAY_TELEMETRY_SHUTDOWN_TIMEOUT_SECONDS",
        "LANGFUSE_LOG_LEVEL",
        "LANGFUSE_LOG_FORMAT",
        "LANGFUSE_AI_GATEWAY_WEB_URL",
        "LANGFUSE_AI_GATEWAY_MAX_REQUEST_BYTES",
        "LANGFUSE_AI_GATEWAY_MEMORY_BUDGET_BYTES",
        "LANGFUSE_AI_GATEWAY_REQUEST_MEMORY_OVERHEAD_BYTES",
        "LANGFUSE_AI_GATEWAY_MAX_EXECUTION_SECONDS",
        "LANGFUSE_AI_GATEWAY_STALL_TIMEOUT_SECONDS",
        "LANGFUSE_AI_GATEWAY_EXTERNAL_GUARDRAIL_TIMEOUT_SECONDS",
        "LANGFUSE_AI_GATEWAY_GUARDRAIL_MAX_SCAN_BYTES",
        "LANGFUSE_REQUIRE_FIPS",
    ] {
        let output = Command::new(env!("CARGO_BIN_EXE_ai-gateway"))
            .env_clear()
            .env(
                "LANGFUSE_AI_GATEWAY_LISTEN_ADDRESS",
                listener.local_addr().unwrap().to_string(),
            )
            .env(name, "example-sensitive-value")
            .output()
            .unwrap();
        assert!(!output.status.success());
        let error = String::from_utf8(output.stderr).unwrap();
        assert!(error.contains(name), "{error}");
        assert!(!error.contains("example-sensitive-value"));
        assert!(output.stdout.is_empty());
    }
}

#[test]
fn occupied_listener_exits_unsuccessfully() {
    #[expect(
        clippy::disallowed_methods,
        reason = "synchronous test has no Tokio runtime"
    )]
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let output = Command::new(env!("CARGO_BIN_EXE_ai-gateway"))
        .env_clear()
        .env(
            "LANGFUSE_AI_GATEWAY_LISTEN_ADDRESS",
            listener.local_addr().unwrap().to_string(),
        )
        .output()
        .unwrap();
    assert!(!output.status.success());
    assert!(
        String::from_utf8(output.stderr)
            .unwrap()
            .contains("gateway startup or shutdown failed")
    );
}

#[test]
fn occupied_listener_uses_next_port_when_enabled() {
    use std::{
        io::{BufRead, BufReader},
        process::Stdio,
        sync::mpsc,
        time::Duration,
    };

    #[expect(
        clippy::disallowed_methods,
        reason = "synchronous test has no Tokio runtime"
    )]
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let occupied_address = listener.local_addr().unwrap();
    assert_ne!(occupied_address.port(), u16::MAX);

    let mut child = Command::new(env!("CARGO_BIN_EXE_ai-gateway"))
        .env_clear()
        .env(
            "LANGFUSE_AI_GATEWAY_LISTEN_ADDRESS",
            occupied_address.to_string(),
        )
        .env("LANGFUSE_AI_GATEWAY_AUTO_INCREMENT_LISTEN_PORT", "true")
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .unwrap();
    let stdout = child.stdout.take().unwrap();
    let (sender, receiver) = mpsc::channel();
    let reader = std::thread::spawn(move || {
        let mut lines = BufReader::new(stdout).lines();
        let result = lines.find(|line| {
            line.as_ref()
                .is_ok_and(|line| line.contains("gateway listening"))
        });
        let _ = sender.send(result);
    });
    let line = receiver
        .recv_timeout(Duration::from_secs(10))
        .expect("gateway must start on the next available port")
        .expect("gateway must emit a startup log")
        .unwrap();
    let _ = child.kill();
    child.wait().unwrap();
    reader.join().unwrap();

    assert!(!line.contains(&occupied_address.to_string()), "{line}");
}

#[test]
fn lifecycle_logs_follow_the_shared_format() {
    use std::{
        io::{BufRead, BufReader},
        process::Stdio,
        sync::mpsc,
        time::Duration,
    };

    for format in [None, Some("text"), Some("json")] {
        let mut command = Command::new(env!("CARGO_BIN_EXE_ai-gateway"));
        command
            .env_clear()
            .env("LANGFUSE_AI_GATEWAY_LISTEN_ADDRESS", "127.0.0.1:0")
            .stdout(Stdio::piped())
            .stderr(Stdio::null());
        if let Some(format) = format {
            command.env("LANGFUSE_LOG_FORMAT", format);
        }
        let mut child = command.spawn().unwrap();
        let stdout = child.stdout.take().unwrap();
        let (sender, receiver) = mpsc::channel();
        let reader = std::thread::spawn(move || {
            let mut line = String::new();
            let result = BufReader::new(stdout).read_line(&mut line).map(|_| line);
            let _ = sender.send(result);
        });
        let result = receiver.recv_timeout(Duration::from_secs(10));
        let _ = child.kill();
        child.wait().unwrap();
        reader.join().unwrap();
        let line = result.expect("gateway must emit a startup log").unwrap();
        assert!(line.contains("gateway listening"), "{format:?}: {line}");
        assert!(
            !line.contains('\u{1b}'),
            "logs must not contain ANSI escapes: {line}"
        );
        if format == Some("json") {
            assert!(
                line.starts_with('{') && line.trim_end().ends_with('}'),
                "{line}"
            );
            assert!(line.contains("\"level\":\"INFO\""), "{line}");
            assert!(line.contains("\"address\":\"127.0.0.1:"), "{line}");
        } else {
            assert!(!line.starts_with('{'), "{line}");
            assert!(
                line.contains("INFO") && line.contains("address=127.0.0.1:"),
                "{line}"
            );
        }
    }
}

#[cfg(feature = "fips")]
#[test]
fn starts_when_fips_mode_is_required() {
    use std::{
        io::{BufRead, BufReader},
        process::Stdio,
        sync::mpsc,
        time::Duration,
    };

    let mut child = Command::new(env!("CARGO_BIN_EXE_ai-gateway"))
        .env_clear()
        .env("LANGFUSE_AI_GATEWAY_LISTEN_ADDRESS", "127.0.0.1:0")
        .env("LANGFUSE_REQUIRE_FIPS", "true")
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
    let stdout = child.stdout.take().unwrap();
    let (sender, receiver) = mpsc::channel();
    let reader = std::thread::spawn(move || {
        let mut collected = Vec::new();
        for line in BufReader::new(stdout).lines() {
            match line {
                Ok(line) => {
                    let listening = line.contains("gateway listening");
                    collected.push(line);
                    if listening {
                        break;
                    }
                }
                Err(error) => {
                    let _ = sender.send(Err(error));
                    return;
                }
            }
        }
        let _ = sender.send(Ok(collected));
    });
    let result = receiver.recv_timeout(Duration::from_secs(10));
    let _ = child.kill();
    child.wait().unwrap();
    reader.join().unwrap();
    let lines = result
        .expect("gateway must start with LANGFUSE_REQUIRE_FIPS=true")
        .unwrap();
    assert!(
        lines.iter().any(|line| {
            line.contains("FIPS 140-3 mode active")
                && line.contains("fips_module=\"AWS-LC-FIPS\"")
                && line.contains("awslc_version=")
        }),
        "missing FIPS active log with module identity: {lines:?}"
    );
    assert!(
        lines.iter().any(|line| line.contains("gateway listening")),
        "missing listening log: {lines:?}"
    );
}

#[cfg(not(feature = "fips"))]
#[test]
fn fails_closed_when_fips_mode_is_required_without_fips_feature() {
    let output = Command::new(env!("CARGO_BIN_EXE_ai-gateway"))
        .env_clear()
        .env("LANGFUSE_AI_GATEWAY_LISTEN_ADDRESS", "127.0.0.1:0")
        .env("LANGFUSE_REQUIRE_FIPS", "true")
        .output()
        .unwrap();
    assert!(!output.status.success());
    let error = String::from_utf8(output.stderr).unwrap();
    assert!(error.contains("LANGFUSE_REQUIRE_FIPS=true"), "{error}");
    assert!(output.stdout.is_empty());
}
