const plugin=require("@opencode/plugin");
const architecture=require("./architecture-panel");
module.exports=plugin.defineWindow(ctx=>{architecture(ctx);});
