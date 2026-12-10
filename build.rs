fn main() {
    println!("cargo:rerun-if-changed=icon.ico");
    println!("cargo:rerun-if-changed=dist");
    let mut res = winres::WindowsResource::new();
    res.set_icon("icon.ico");
    let _ = res.compile();
}
