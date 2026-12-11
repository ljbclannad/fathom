package dev.fathom.typehandler;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.core.type.TypeReference;
import org.apache.ibatis.type.MappedTypes;

import java.util.ArrayList;
import java.util.List;

@MappedTypes(List.class)
public class JsonbStringListTypeHandler extends AbstractJsonbTypeHandler<List<String>> {

    private static final TypeReference<ArrayList<String>> LIST_TYPE = new TypeReference<>() {};

    @Override
    protected String defaultJson() {
        return "[]";
    }

    @Override
    protected List<String> parseJson(String json) throws JsonProcessingException {
        return OBJECT_MAPPER.readValue(json, LIST_TYPE);
    }
}
