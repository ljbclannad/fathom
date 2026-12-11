package dev.fathom.typehandler;

import com.fasterxml.jackson.core.JsonProcessingException;
import dev.fathom.model.SecurityReport;
import org.apache.ibatis.type.MappedTypes;

@MappedTypes(SecurityReport.class)
public class JsonbSecurityReportTypeHandler extends AbstractJsonbTypeHandler<SecurityReport> {

    @Override
    protected String defaultJson() {
        return "{\"risk_level\":\"low\",\"has_skill_md\":false,\"findings\":[]}";
    }

    @Override
    protected SecurityReport parseJson(String json) throws JsonProcessingException {
        SecurityReport report = OBJECT_MAPPER.readValue(json, SecurityReport.class);
        return report != null ? report : new SecurityReport();
    }
}
