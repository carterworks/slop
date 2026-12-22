// Seed the raw pi32v2 image at its JLFS entry point.
// @category Analysis

import ghidra.app.script.GhidraScript;
import ghidra.program.model.address.Address;

public class SeedEntry extends GhidraScript {
    @Override
    public void run() throws Exception {
        Address entry = toAddr(0x01e000c0L);
        disassemble(entry);
        if (getFunctionAt(entry) == null) {
            createFunction(entry, "entry");
        }
        addEntryPoint(entry);
        analyzeAll(currentProgram);
        println("instructions=" + currentProgram.getListing().getNumInstructions());
        println("functions=" + currentProgram.getFunctionManager().getFunctionCount());
    }
}
