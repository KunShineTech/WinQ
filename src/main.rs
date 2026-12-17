fn main() -> std::process::ExitCode {
    let input = std::env::args().skip(1).collect::<Vec<_>>().join(" ");
    match winq::plan(&input) {
        Ok(steps) => {
            println!("WinQ · 仅预览 · {} 步", steps.len());
            for (i, s) in steps.iter().enumerate() {
                println!("{:02}  {}  {}", i + 1, s.title, s.detail)
            }
            std::process::ExitCode::SUCCESS
        }
        Err(e) => {
            eprintln!("{e}");
            std::process::ExitCode::from(2)
        }
    }
}
